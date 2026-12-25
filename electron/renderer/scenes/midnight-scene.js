/**
 * DeepAudio Midnight Scene — v3.14 真实星空
 *
 * 物理层：Galaxy 星空（React Bits Galaxy shader 的 vanilla WebGL2 移植，安静深夜参数）
 *  + Aceternity Meteors 式单颗流星（每 8–15s 一颗，215° 方向、上半屏、尾迹渐隐）
 * 远景层：深空渐变 + 地平线雾光 + CSS 弯月（8s 呼吸光晕）
 * 降级：prefers-reduced-motion / WebGL2 不可用 → 静态星点 + CSS 闪烁
 * 性能：DPR ≤ 1.5；document.hidden 暂停 rAF；低帧率自动降低 density / layers
 */
import { GALAXY_VERTEX, GALAXY_FRAGMENT } from './galaxy-shader.js';

const DPR_MAX = 1.5;
const STAR_COLORS = new Float32Array([
  0.86, 0.92, 1.0,
  0.78, 0.86, 1.0,
  1.0, 0.94, 0.84,
  0.90, 0.88, 1.0,
]);
// 星空为柔光点阵：内部固定按 CSS 尺寸 0.6x 渲染后放大（≤1.5 上限，且不受高 DPI 放大影响），片元成本约为原来的 1/6
const GALAXY_SCALE = 0.6;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function createGalaxy(canvas, initial, onPerf) {
  const gl = canvas.getContext('webgl2', {
    alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false,
  });
  if (!gl) return null;

  const makeProgram = (defines) => {
    const vert = gl.createShader(gl.VERTEX_SHADER);
    const frag = gl.createShader(gl.FRAGMENT_SHADER);
    if (!vert || !frag) return null;
    gl.shaderSource(vert, GALAXY_VERTEX);
    gl.shaderSource(frag, GALAXY_FRAGMENT.replace('\n', `\n${defines}`));
    gl.compileShader(vert);
    gl.compileShader(frag);
    if (!gl.getShaderParameter(frag, gl.COMPILE_STATUS)) {
      console.warn('[galaxy] fragment compile failed:', gl.getShaderInfoLog(frag));
      return null;
    }
    const prog = gl.createProgram();
    gl.attachShader(prog, vert);
    gl.attachShader(prog, frag);
    gl.bindAttribLocation(prog, 0, 'aPosition');
    gl.linkProgram(prog);
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
      console.warn('[galaxy] link failed:', gl.getProgramInfoLog(prog));
      return null;
    }
    const uniforms = {};
    const count = gl.getProgramParameter(prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < count; i++) {
      const info = gl.getActiveUniform(prog, i);
      if (info) uniforms[info.name.replace('[0]', '')] = gl.getUniformLocation(prog, info.name);
    }
    return { program: prog, uniforms };
  };

  const baseProg = makeProgram('');
  const repelProg = makeProgram('#define REPEL\n');
  if (!baseProg || !repelProg) {
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return null;
  }

  const buffer = gl.createBuffer();
  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const settings = Object.assign({
    focal: [0.5, 0.5],
    rotation: [1, 0],
    starSpeed: 0.15,
    speed: 0.5,
    density: 1.05,
    hueShift: 205,
    glowIntensity: 0.25,
    saturation: 0.12,
    mouseRepulsion: true,
    repulsionStrength: 0.6,
    twinkleIntensity: 0.8,
    rotationSpeed: 0.02,
    layers: 3,
    starSize: 2.7,
    flareIntensity: 1.0,
    opacity: 1,
  }, initial || {});

  const pointer = { x: 0.5, y: 0.5, inside: false };
  const state = { time: 0, gloss: 0, depth: 0, angle: 0, mx: 0.5, my: 0.5, active: 0, reveal: 1 };
  let raf = 0;
  let last = 0;
  let paused = false;
  let destroyed = false;
  let visible = true;
  let perfFrames = 0, perfWindowStart = 0, degrade = 0;

  function resize() {
    if (destroyed) return;
    const rect = canvas.getBoundingClientRect();
    const cssW = Math.max(1, rect.width || window.innerWidth || 1280);
    const cssH = Math.max(1, rect.height || window.innerHeight || 800);
    const ratio = Math.min(window.devicePixelRatio || 1, 1) * GALAXY_SCALE;
    const nw = Math.max(1, Math.round(cssW * ratio));
    const nh = Math.max(1, Math.round(cssH * ratio));
    if (canvas.width !== nw || canvas.height !== nh) { canvas.width = nw; canvas.height = nh; }
    render();
    wake();
  }

  function render() {
    if (destroyed) return;
    const repel = settings.autoCenterRepulsion > 0 || (settings.mouseRepulsion && settings.repulsionStrength > 0 && state.active > 0.001);
    const prog = repel ? repelProg : baseProg;
    const u = prog.uniforms;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(prog.program);
    gl.bindVertexArray(vao);
    gl.uniform1f(u.uTime, state.time);
    gl.uniform2f(u.uResolution, canvas.width, canvas.height);
    gl.uniform2f(u.uFocal, settings.focal[0], settings.focal[1]);
    gl.uniform2f(u.uRotation, settings.rotation[0], settings.rotation[1]);
    gl.uniform1f(u.uGloss, state.gloss);
    gl.uniform1f(u.uDepth, state.depth);
    gl.uniform1f(u.uDensity, settings.density);
    gl.uniform1f(u.uHueShift, settings.hueShift);
    gl.uniform1f(u.uSpeed, settings.speed);
    gl.uniform2f(u.uMouse, state.mx, state.my);
    gl.uniform1f(u.uStarGlow, 0.05 * settings.glowIntensity * settings.starSize);
    gl.uniform1f(u.uFlareGain, settings.glowIntensity * settings.flareIntensity);
    gl.uniform1f(u.uSquash, 0);
    gl.uniform1f(u.uSaturation, settings.saturation);
    gl.uniform1f(u.uMouseRepulsion, settings.mouseRepulsion ? 1 : 0);
    gl.uniform1f(u.uTwinkleIntensity, settings.twinkleIntensity);
    gl.uniform1f(u.uRotationAngle, state.angle);
    gl.uniform1f(u.uRepulsionStrength, settings.repulsionStrength);
    gl.uniform1f(u.uMouseActiveFactor, state.active);
    gl.uniform1f(u.uAutoCenterRepulsion, 0);
    gl.uniform1i(u.uLayers, settings.layers);
    gl.uniform1f(u.uWarp, 0);
    gl.uniform1f(u.uReveal, state.reveal);
    gl.uniform1f(u.uMode, 1); // transparent stars, premultiplied alpha
    gl.uniform1f(u.uOpacity, settings.opacity);
    if (u.uColors) gl.uniform3fv(u.uColors, STAR_COLORS);
    if (u.uColorCount) gl.uniform1i(u.uColorCount, 4);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function frame(now) {
    raf = 0;
    if (destroyed || paused || document.hidden || !visible) return;
    if (!last) { last = now; perfWindowStart = now; perfFrames = 0; }
    const dt = clamp((now - last) / 1000, 0.0005, 0.05);
    last = now;
    // 性能采样：连续 2.6s 平均 FPS < 45 时自动降密（最多两档）
    perfFrames++;
    const elapsed = now - perfWindowStart;
    if (elapsed >= 2600) {
      const fps = perfFrames / (elapsed / 1000);
      perfFrames = 0; perfWindowStart = now;
      if (fps < 45 && degrade < 2) {
        degrade++;
        settings.density = Math.max(0.45, settings.density * 0.78);
        settings.layers = Math.max(2, settings.layers - 1);
        if (typeof onPerf === 'function') { try { onPerf(fps, degrade); } catch {} }
      } else if (degrade === 0 && typeof onPerf === 'function') {
        try { onPerf(fps, 0); } catch {}
      }
    }

    state.time += dt;
    const flight = settings.starSpeed / 10;
    state.gloss += dt * flight;
    state.depth += dt * flight * settings.speed;
    state.angle += dt * settings.rotationSpeed;

    const follow = 1 - Math.exp(-dt / 0.325);
    const engaged = settings.mouseRepulsion && pointer.inside;
    if (engaged) {
      state.mx += (pointer.x - state.mx) * follow;
      state.my += (pointer.y - state.my) * follow;
    }
    const target = engaged ? 1 : 0;
    state.active += (target - state.active) * follow;
    if (Math.abs(target - state.active) < 0.001) state.active = target;

    render();
    raf = requestAnimationFrame(frame);
  }

  function wake() {
    if (!raf && !destroyed && !paused && !document.hidden && visible) {
      last = 0;
      raf = requestAnimationFrame(frame);
    }
  }

  function onPointerMove(e) {
    const x = e.clientX / Math.max(1, window.innerWidth);
    const y = 1 - e.clientY / Math.max(1, window.innerHeight);
    pointer.x = clamp(x, 0, 1);
    pointer.y = clamp(y, 0, 1);
    pointer.inside = true;
    wake();
  }
  function onPointerLeave() { pointer.inside = false; wake(); }

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  document.documentElement.addEventListener('pointerleave', onPointerLeave);
  const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => resize()) : null;
  if (ro) ro.observe(canvas);
  window.addEventListener('resize', resize);

  resize();

  return {
    setPaused(next) {
      paused = !!next;
      if (paused) { if (raf) { cancelAnimationFrame(raf); raf = 0; } }
      else { last = 0; wake(); }
    },
    setVisible(v) { visible = !!v; if (!visible && raf) { cancelAnimationFrame(raf); raf = 0; } else wake(); },
    resize,
    destroy() {
      if (destroyed) return;
      destroyed = true;
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      window.removeEventListener('pointermove', onPointerMove);
      document.documentElement.removeEventListener('pointerleave', onPointerLeave);
      window.removeEventListener('resize', resize);
      if (ro) ro.disconnect();
      try { gl.deleteProgram(baseProg.program); gl.deleteProgram(repelProg.program); gl.deleteBuffer(buffer); gl.deleteVertexArray(vao); } catch {}
      try { gl.getExtension('WEBGL_lose_context')?.loseContext(); } catch {}
    },
  };
}

export async function create(api) {
  const { layer } = api;
  const root = document.createElement('div');
  root.className = 'midnight-scene';
  root.innerHTML = `
    <div class="midnight-sky"></div>
    <div class="galaxy-wrap"><canvas class="galaxy-canvas" aria-hidden="true"></canvas></div>
    <div class="midnight-stars-css" aria-hidden="true"></div>
    <div class="midnight-moon" aria-hidden="true"><i></i></div>
    <div class="midnight-horizon" aria-hidden="true"></div>
    <div class="meteor-field" aria-hidden="true"></div>
  `;
  const canvas = root.querySelector('.galaxy-canvas');
  {
    // 插入 DOM 前先定好初始内部尺寸（0.75x CSS，柔光星点放大后仍清晰），避免挂载后改尺寸卡顿
    const ratio = Math.min(window.devicePixelRatio || 1, 1) * 0.75;
    canvas.width = Math.max(1, Math.round((window.innerWidth || 1280) * ratio));
    canvas.height = Math.max(1, Math.round((window.innerHeight || 800) * ratio));
  }
  layer.appendChild(root);
  const fallbackEl = root.querySelector('.midnight-stars-css');
  // 流星放在 UI 之上的透明覆盖层：穿透面板仍清晰可见（玻璃面板会把背后的细线模糊掉）
  const meteorField = document.createElement('div');
  meteorField.className = 'meteor-overlay';
  meteorField.setAttribute('aria-hidden', 'true');
  document.body.appendChild(meteorField);

  let disposed = false;
  let paused = !!api.getReduced() ? true : document.hidden;
  let reduced = !!api.getReduced();
  let galaxy = null;
  let meteorTimer = 0;
  const meteorEls = new Set();

  function useFallback(reason) {
    root.classList.add('css-stars');
    root.dataset.mode = 'fallback';
    layer.dataset.mode = 'fallback';
    api.onFallback && api.onFallback(reason || 'fallback');
    if (galaxy) { try { galaxy.destroy(); } catch {} galaxy = null; }
    if (canvas) canvas.style.display = 'none';
    if (fallbackEl) fallbackEl.style.display = '';
  }

  let galaxyPending = false;
  function scheduleGalaxy() {
    if (disposed || reduced || galaxy || galaxyPending) return;
    galaxyPending = true;
    root.dataset.mode = 'boot';
    layer.dataset.mode = 'boot';
    requestAnimationFrame(() => setTimeout(() => {
      galaxyPending = false;
      if (disposed || paused || reduced || galaxy) return;
      tryGalaxy();
    }, 0));
  }
  function tryGalaxy() {
    if (disposed || reduced) { useFallback('reduced'); return; }
    try {
      galaxy = createGalaxy(canvas, null, (fps, degrade) => {
        layer.dataset.perf = degrade ? ('lite' + degrade) : 'ok';
      });
      if (!galaxy) { useFallback('webgl'); return; }
      root.classList.remove('css-stars');
      root.dataset.mode = 'galaxy';
      layer.dataset.mode = 'galaxy';
      if (fallbackEl) fallbackEl.style.display = 'none';
      if (canvas) canvas.style.display = '';
      api.onReady && api.onReady();
      galaxy.setPaused(paused);
    } catch (e) {
      useFallback('webgl');
    }
  }

  // ── 流星：每 8–15s 随机 1 颗，上半屏，215° 方向（左上→右下屏幕中的下左） ──
  function spawnMeteor() {
    if (disposed) return;
    if (paused || reduced) { scheduleMeteor(); return; }
    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 800;
    const startX = w * (0.34 + Math.random() * 0.5);
    const startY = h * (0.04 + Math.random() * 0.24);
    const dist = 260 + Math.random() * 230;
    const rad = 35 * Math.PI / 180; // 屏幕坐标系：数学 215° = 左下；尾迹沿右上 35°
    const dx = -Math.cos(rad) * dist;
    const dy = Math.sin(rad) * dist;
    const dur = 1.15 + Math.random() * 0.55;
    const el = document.createElement('span');
    el.className = 'meteor';
    el.style.left = startX.toFixed(1) + 'px';
    el.style.top = startY.toFixed(1) + 'px';
    el.style.setProperty('--mx', dx.toFixed(1) + 'px');
    el.style.setProperty('--my', dy.toFixed(1) + 'px');
    el.style.setProperty('--mdur', dur.toFixed(2) + 's');
    el.innerHTML = '<i></i>';
    meteorField.appendChild(el);
    meteorEls.add(el);
    const cleanup = () => { meteorEls.delete(el); try { el.remove(); } catch {} };
    el.addEventListener('animationend', cleanup, { once: true });
    setTimeout(cleanup, (dur + 0.6) * 1000);
    scheduleMeteor();
  }
  function scheduleMeteor() {
    clearTimeout(meteorTimer);
    if (disposed) return;
    meteorTimer = setTimeout(spawnMeteor, 8000 + Math.random() * 7000);
  }

  // ── 生命周期 ──
  let resizeTimer = 0;
  function onResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => { if (galaxy && !disposed) galaxy.resize(); }, 160);
  }
  window.addEventListener('resize', onResize);

  function onVisibility() {
    // 由 SceneRenderer 统一 setPaused 控制；此处兜底处理直接可见性
    if (document.hidden) setPaused(true);
    else setPaused(false);
  }
  document.addEventListener('visibilitychange', onVisibility);

  function setPaused(next) {
    paused = !!next;
    if (galaxy) galaxy.setPaused(paused);
    else if (!paused && !reduced && !galaxy && root.dataset.mode === 'boot') scheduleGalaxy();
  }

  function setReduced(next) {
    const val = !!next;
    if (val === reduced) return;
    reduced = val;
    if (reduced) {
      useFallback('reduced');
    } else if (root.classList.contains('css-stars')) {
      scheduleGalaxy();
    }
  }

  function setVisual(v) {
    // 色调已由 SceneRenderer 写入 --scene-accent*；星空保持近银白，仅玻璃面板/月亮辉光继承封面色
  }

  function destroy() {
    if (disposed) return;
    disposed = true;
    clearTimeout(meteorTimer);
    clearTimeout(resizeTimer);
    window.removeEventListener('resize', onResize);
    document.removeEventListener('visibilitychange', onVisibility);
    if (galaxy) { try { galaxy.destroy(); } catch {} galaxy = null; }
    for (const el of meteorEls) { try { el.remove(); } catch {} }
    meteorEls.clear();
    try { meteorField.remove(); } catch {}
    try { root.remove(); } catch {}
  }

  if (reduced) useFallback('reduced');
  else scheduleGalaxy();
  scheduleMeteor();

  return {
    setVisual,
    setPaused,
    setReduced,
    destroy,
  };
}
