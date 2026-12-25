/**
 * DeepAudio SceneRenderer — v3.14 Murmur 场景皮肤系统
 *
 * 三层结构：远景层（场景模块内：虚化封面 + 机位光斑 / 深空）→ 物理层（WebGL 雨滴 / Galaxy 星空 + 流星）→ UI 玻璃面板层（style.css）
 * - 仅由用户手动切换雨天台 / 深夜台触发；无自动/定时切换
 * - 两个场景共用 #scene-stage 容器，切换时旧层淡出、新层淡入（1.7s 交叉过渡）
 * - 场景模块动态 import 懒加载；切走后销毁实例并主动释放 WebGL 上下文
 * - 环境音：本地 loop 音频；首次用户交互后才允许播放；随场景交叉淡入淡出
 * - 封面联动：/api/cover 同源代理 + canvas 取色 → --scene-accent* CSS 变量
 */
(() => {
  'use strict';

  const RAIN_LABELS = ['细雨', '中雨', '大雨'];
  const RAIN_VOL = [0.10, 0.17, 0.25];
  const NIGHT_VOL = 0.12; // 比中雨低约 30%
  const TRANSITION_MS = 1700;
  const AMBIENT_MS = 1700;
  const RAIN_KEY = 'da_rain_intensity';
  const SCENE_URLS = {
    rainy: '/scenes/rain-scene.js',
    midnight: '/scenes/midnight-scene.js',
  };

  const docEl = document.documentElement;
  const body = document.body;

  const layers = {};
  const entries = {
    rainy: { key: 'rainy', layer: null, instance: null, loading: null, leaveTimer: null, epoch: 0 },
    midnight: { key: 'midnight', layer: null, instance: null, loading: null, leaveTimer: null, epoch: 0 },
  };

  const state = {
    scene: null,
    desired: null,
    visual: null,
    palette: null,
    trackKey: '',
    coverSeq: 0,
    rainLevel: clampInt(Number(readLS(RAIN_KEY, 1)), 0, 2),
    muted: false,
    interacted: false,
    hidden: !!document.hidden,
    reduced: !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches),
    coverCache: new Map(),
    scriptCache: new Map(),
    syncTimer: 0,
    ambient: {
      rainy: { el: null, cur: 0, from: 0, to: 0, t0: 0, dur: 0, wantPlay: false },
      midnight: { el: null, cur: 0, from: 0, to: 0, t0: 0, dur: 0, wantPlay: false },
    },
    ambientTimer: 0,
    hudEl: null,
    rainInput: null,
    rainLabel: null,
  };

  function readLS(k, fb) { try { const v = localStorage.getItem(k); return v == null ? fb : v; } catch { return fb; } }
  function clampInt(v, a, b) { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.max(a, Math.min(b, n)) : a; }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360 / 360; s = clamp(s, 0, 1); l = clamp(l, 0, 1);
    if (s === 0) { const c = Math.round(l * 255); return [c, c, c]; }
    const hue2 = (p, q, t) => { if (t < 0) t += 1; if (t > 1) t -= 1; if (t < 1 / 6) return p + (q - p) * 6 * t; if (t < 1 / 2) return q; if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6; return p; };
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s, p = 2 * l - q;
    return [Math.round(hue2(p, q, h + 1 / 3) * 255), Math.round(hue2(p, q, h) * 255), Math.round(hue2(p, q, h - 1 / 3) * 255)];
  }
  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0; const l = (max + min) / 2;
    const d = max - min;
    if (d > 0) {
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0));
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
    }
    return [h, s, l];
  }

  // ── DOM refs ──
  function cacheDom() {
    layers.rainy = document.querySelector('#scene-stage [data-layer="rainy"]');
    layers.midnight = document.querySelector('#scene-stage [data-layer="midnight"]');
    entries.rainy.layer = layers.rainy;
    entries.midnight.layer = layers.midnight;
    state.hudEl = document.querySelector('#scene-hud');
    state.rainInput = document.querySelector('#rain-intensity');
    state.rainLabel = document.querySelector('#rain-intensity-label');
  }

  function applyPaletteToCss(palette, scene) {
    const isMidnight = scene === 'midnight' || (!scene && state.desired === 'midnight');
    let accent = palette?.accent || (isMidnight ? [124, 152, 214] : [116, 170, 214]);
    if (isMidnight) {
      const [h, s, l] = rgbToHsl(accent[0], accent[1], accent[2]);
      accent = hslToRgb(h, Math.min(0.38, s * 0.55), clamp(l, 0.58, 0.72));
    } else {
      const [h, s, l] = rgbToHsl(accent[0], accent[1], accent[2]);
      accent = hslToRgb(h, clamp(s, 0.32, 0.72), clamp(l, 0.58, 0.76));
    }
    const soft = accent.map((c) => Math.round(c + (255 - c) * 0.45));
    const deep = accent.map((c) => Math.round(c * 0.52));
    docEl.style.setProperty('--scene-accent-rgb', accent.join(', '));
    docEl.style.setProperty('--scene-accent', `rgb(${accent.join(', ')})`);
    docEl.style.setProperty('--scene-accent-soft', `rgb(${soft.join(', ')})`);
    docEl.style.setProperty('--scene-accent-deep', `rgb(${deep.join(', ')})`);
  }

  // ── Cover loading / palette extraction ──
  function loadImage(src, timeoutMs = 6500) {
    return new Promise((resolve, reject) => {
      if (!src) return reject(new Error('no_src'));
      const img = new Image();
      let done = false;
      const timer = setTimeout(() => { if (!done) { done = true; reject(new Error('timeout')); } }, timeoutMs);
      img.onload = () => { if (!done) { done = true; clearTimeout(timer); resolve(img); } };
      img.onerror = () => { if (!done) { done = true; clearTimeout(timer); reject(new Error('load_error')); } };
      img.decoding = 'async';
      img.src = src;
    });
  }

  function extractPalette(img) {
    try {
      const size = 48;
      const c = document.createElement('canvas'); c.width = size; c.height = size;
      const ctx = c.getContext('2d', { willReadFrequently: true });
      if (!ctx) return null;
      ctx.drawImage(img, 0, 0, size, size);
      const data = ctx.getImageData(0, 0, size, size).data;
      const buckets = new Map();
      for (let i = 0; i < data.length; i += 4) {
        const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
        if (a < 160) continue;
        const max = Math.max(r, g, b), min = Math.min(r, g, b);
        const lum = (r * 0.299 + g * 0.587 + b * 0.114) / 255;
        if (lum < 0.05 || lum > 0.96) continue;
        const sat = max === 0 ? 0 : (max - min) / max;
        const qr = r >> 4, qg = g >> 4, qb = b >> 4;
        const key = (qr << 8) | (qg << 4) | qb;
        let item = buckets.get(key);
        if (!item) { item = { r: 0, g: 0, b: 0, w: 0 }; buckets.set(key, item); }
        const w = 1 + sat * 1.6 + (1 - Math.abs(lum - 0.52)) * 0.8;
        item.r += r * w; item.g += g * w; item.b += b * w; item.w += w;
      }
      if (!buckets.size) return null;
      const list = [...buckets.values()].map((b) => {
        const r = Math.round(b.r / b.w), g = Math.round(b.g / b.w), bl = Math.round(b.b / b.w);
        const [h, s, l] = rgbToHsl(r, g, bl);
        return { r, g, b: bl, w: b.w, s, l, h };
      }).sort((a, b) => b.w - a.w);
      const pick = list[0];
      const vivid = list.find((x) => x.s > 0.28 && x.l > 0.22 && x.l < 0.8 && Math.abs(x.r - pick.r) + Math.abs(x.g - pick.g) + Math.abs(x.b - pick.b) > 90);
      const accentSrc = vivid || pick;
      const [h, s, l] = rgbToHsl(accentSrc.r, accentSrc.g, accentSrc.b);
      const accent = hslToRgb(h, clamp(s, 0.42, 0.78), clamp(l, 0.5, 0.66));
      const soft = hslToRgb(h, clamp(s * 0.7, 0.25, 0.6), clamp(l + 0.18, 0.62, 0.82));
      return { accent, soft, dominant: [pick.r, pick.g, pick.b], hue: h };
    } catch {
      return null;
    }
  }

  function hashStr(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < String(str).length; i++) { h ^= String(str).charCodeAt(i); h = Math.imul(h, 16777619); }
    return h >>> 0;
  }

  // 无封面（未播放 / 代理失败）时的确定性抽象唱片色场，避免场景空黑或出现巨幅模糊黑圆
  function makeFallbackArt(seed, title, artist) {
    const h = hashStr(seed || title || 'DeepAudio');
    const hue = (h % 360);
    const hue2 = (hue + 42 + ((h >>> 8) % 70)) % 360;
    const w = 720, hh = 720;
    const c = document.createElement('canvas'); c.width = w; c.height = hh;
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    const g = ctx.createLinearGradient(0, 0, w, hh);
    g.addColorStop(0, `hsl(${hue2}, 46%, 24%)`);
    g.addColorStop(0.48, `hsl(${hue}, 52%, 30%)`);
    g.addColorStop(1, `hsl(${(hue + 300) % 360}, 44%, 13%)`);
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, hh);
    for (let i = 0; i < 6; i++) {
      const x = (h >>> ((i * 3) % 24)) % w;
      const y = (h >>> ((i * 3 + 5) % 24)) % hh;
      const rad = 190 + ((h >>> ((i * 4) % 24)) % 230);
      const rg = ctx.createRadialGradient(x, y, 0, x, y, rad);
      rg.addColorStop(0, `hsla(${(hue + i * 58) % 360}, 78%, 64%, .42)`);
      rg.addColorStop(0.55, `hsla(${(hue + i * 58) % 360}, 70%, 50%, .14)`);
      rg.addColorStop(1, 'hsla(0,0%,0%,0)');
      ctx.fillStyle = rg; ctx.fillRect(0, 0, w, hh);
    }
    // 斜向光带（模拟夜间窗外的灯光轨迹）
    ctx.save();
    ctx.translate(w * 0.5, hh * 0.5);
    ctx.rotate(-0.42);
    const band = ctx.createLinearGradient(-w * 0.7, 0, w * 0.7, 0);
    band.addColorStop(0, 'rgba(255,255,255,0)');
    band.addColorStop(0.45, `hsla(${hue2}, 80%, 78%, .18)`);
    band.addColorStop(0.55, 'rgba(255,255,255,.05)');
    band.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = band; ctx.fillRect(-w, -52, w * 2, 104);
    ctx.restore();
    const vig = ctx.createRadialGradient(w * 0.5, hh * 0.46, hh * 0.18, w * 0.5, hh * 0.5, hh * 0.78);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(1, 'rgba(2,6,14,.55)');
    ctx.fillStyle = vig; ctx.fillRect(0, 0, w, hh);
    try {
      const p = extractPalette(c);
      return { canvas: c, palette: p };
    } catch { return { canvas: c, palette: null }; }
  }

  function applyVisual(visual) {
    state.visual = visual;
    state.palette = visual?.palette || null;
    const sceneForTint = state.scene || state.desired;
    applyPaletteToCss(state.palette, sceneForTint);
    for (const k of Object.keys(entries)) {
      const inst = entries[k].instance;
      if (inst && typeof inst.setVisual === 'function') {
        try { inst.setVisual(visual); } catch (e) { console.warn('scene setVisual failed', e); }
      }
    }
  }

  async function resolveVisual(track) {
    if (!track) {
      const art = makeFallbackArt('deepaudio-idle', 'DeepAudio', '');
      return { image: art?.canvas || null, src: '', palette: art?.palette || null, seed: 'deepaudio-idle', title: '', artist: '', fallback: true };
    }
    const songId = String(track.song_id || '').trim();
    const title = String(track.title || '');
    const artist = String(track.artist || '');
    const cacheKey = /^\d+$/.test(songId) ? `id:${songId}` : `t:${title}|${artist}`;
    const cached = state.coverCache.get(cacheKey);
    if (cached) return cached;
    let src = '';
    if (/^\d+$/.test(songId)) src = `/api/cover?song_id=${encodeURIComponent(songId)}`;
    else if (track.cover && /^(https?:)?\/\//.test(String(track.cover))) src = String(track.cover);
    if (src) {
      try {
        const img = await loadImage(src);
        const palette = extractPalette(img);
        const v = { image: img, src, palette, seed: songId || title || artist, title, artist, fallback: false };
        state.coverCache.set(cacheKey, v);
        if (state.coverCache.size > 24) state.coverCache.delete(state.coverCache.keys().next().value);
        return v;
      } catch { /* fall through to procedural art */ }
    }
    const art = makeFallbackArt(songId || title || artist || 'DeepAudio', title, artist);
    return { image: art?.canvas || null, src: '', palette: art?.palette || null, seed: songId || title || artist || 'fallback', title, artist, fallback: true };
  }

  function setTrack(track) {
    const t = track && typeof track === 'object' ? track : null;
    const songId = String(t?.song_id || '').trim();
    const key = songId ? `id:${songId}` : (t ? `t:${t.title || ''}|${t.artist || ''}` : 'idle');
    if (key === state.trackKey) return;
    state.trackKey = key;
    const seq = ++state.coverSeq;
    resolveVisual(t).then((visual) => {
      if (seq !== state.coverSeq) return;
      applyVisual(visual);
    }).catch(() => {
      if (seq !== state.coverSeq) return;
      const art = makeFallbackArt(songId || key, t?.title || '', t?.artist || '');
      applyVisual({ image: art?.canvas || null, src: '', palette: art?.palette || null, seed: songId || key, title: t?.title || '', artist: t?.artist || '', fallback: true });
    });
  }

  // ── Scene module lifecycle ──
  function loadScriptOnce(src) {
    if (state.scriptCache.has(src)) return state.scriptCache.get(src);
    const p = new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[data-scene-script="${src}"]`);
      if (existing && existing.dataset.loaded === '1') return resolve();
      const el = existing || document.createElement('script');
      el.dataset.sceneScript = src;
      el.addEventListener('load', () => { el.dataset.loaded = '1'; resolve(); }, { once: true });
      el.addEventListener('error', () => reject(new Error('script_load_failed:' + src)), { once: true });
      if (!existing) { el.src = src; el.async = true; document.head.appendChild(el); }
    });
    state.scriptCache.set(src, p);
    p.catch(() => state.scriptCache.delete(src));
    return p;
  }

  async function activate(key) {
    const entry = entries[key];
    if (!entry || !entry.layer) return;
    if (entry.leaveTimer) { clearTimeout(entry.leaveTimer); entry.leaveTimer = null; }
    entry.layer.classList.add('is-active');
    const epoch = ++entry.epoch;
    if (entry.instance) {
      try { entry.instance.setPaused(state.hidden); } catch {}
      if (typeof entry.instance.setRainLevel === 'function') {
        try { entry.instance.setRainLevel(state.rainLevel); } catch {}
      }
      if (state.visual) {
        try { entry.instance.setVisual(state.visual); } catch {}
      }
      return;
    }
    if (entry.loading) return;
    entry.loading = (async () => {
      try {
        const mod = await import(SCENE_URLS[key]);
        if (!entry.layer.classList.contains('is-active')) { entry.loading = null; return; }
        const api = {
          layer: entry.layer,
          getVisual: () => state.visual,
          getPalette: () => state.palette,
          getRainLevel: () => state.rainLevel,
          getReduced: () => state.reduced,
          loadScript: loadScriptOnce,
          onReady: () => { entry.layer.dataset.ready = '1'; },
          onFallback: (reason) => { entry.layer.dataset.fallback = reason || '1'; },
        };
        const instance = await mod.create(api);
        if (!instance) { entry.layer.dataset.ready = 'error'; entry.loading = null; return; }
        // 只要层当前仍处于激活态（包括切走又切回导致的 epoch 变化）就接管；否则销毁释放
        if (!entry.layer.classList.contains('is-active')) {
          try { instance.destroy(); } catch {}
          entry.loading = null;
          return;
        }
        entry.instance = instance;
        entry.layer.dataset.ready = '1';
        if (state.visual) { try { instance.setVisual(state.visual); } catch {} }
        try { instance.setPaused(state.hidden); } catch {}
        entry.loading = null;
      } catch (e) {
        entry.loading = null;
        entry.layer.dataset.ready = 'error';
        entry.layer.dataset.fallback = 'load';
        console.warn(`[scene] ${key} init failed:`, e && e.message ? e.message : e);
      }
    })();
  }

  function deactivate(key) {
    const entry = entries[key];
    if (!entry || !entry.layer) return;
    entry.layer.classList.remove('is-active');
    entry.epoch++;
    if (entry.leaveTimer) clearTimeout(entry.leaveTimer);
    entry.leaveTimer = setTimeout(() => {
      entry.leaveTimer = null;
      if (entry.layer.classList.contains('is-active')) return;
      if (entry.instance) {
        try { entry.instance.destroy(); } catch {}
        entry.instance = null;
      }
      entry.loading = null;
      entry.layer.innerHTML = '';
      delete entry.layer.dataset.ready;
      delete entry.layer.dataset.fallback;
      delete entry.layer.dataset.perf;
    }, TRANSITION_MS + 180);
  }

  // ── Scene switching ──
  function isAppRevealed() {
    const app = document.querySelector('#app');
    const login = document.querySelector('#login-overlay');
    const boot = document.querySelector('#boot-overlay');
    return !!app && !app.classList.contains('hidden')
      && !!login && login.classList.contains('hidden')
      && (!boot || boot.classList.contains('hidden'));
  }

  function computeDesired() {
    const key = body.dataset.scene;
    if (!isAppRevealed()) return null;
    return (key === 'rainy' || key === 'midnight') ? key : null;
  }

  function refreshBodyClasses() {
    body.classList.toggle('scene-live-rainy', state.scene === 'rainy');
    body.classList.toggle('scene-live-midnight', state.scene === 'midnight');
    if (state.hudEl) state.hudEl.setAttribute('aria-hidden', state.scene === 'rainy' ? 'false' : 'true');
  }

  function syncScene(force = false) {
    const desired = computeDesired();
    if (!force && desired === state.desired && state.scene === desired) { refreshBodyClasses(); syncAmbientTargets(); return; }
    const prev = state.scene;
    state.desired = desired;
    if (desired === prev) {
      refreshBodyClasses();
      syncAmbientTargets();
      return;
    }
    state.scene = desired;
    if (prev) deactivate(prev);
    if (desired) activate(desired);
    refreshBodyClasses();
    applyPaletteToCss(state.palette, desired);
    syncAmbientTargets();
  }

  function scheduleSync(delay = 30) {
    if (state.syncTimer) return;
    state.syncTimer = setTimeout(() => {
      state.syncTimer = 0;
      syncScene();
    }, delay);
  }

  // ── Rain intensity HUD ──
  function syncRainHud() {
    if (state.rainInput && String(state.rainInput.value) !== String(state.rainLevel)) state.rainInput.value = String(state.rainLevel);
    if (state.rainLabel) state.rainLabel.textContent = RAIN_LABELS[state.rainLevel];
    if (state.hudEl) state.hudEl.dataset.level = String(state.rainLevel);
    if (state.rainInput) state.rainInput.setAttribute('aria-valuetext', RAIN_LABELS[state.rainLevel]);
    docEl.style.setProperty('--rain-level', String(state.rainLevel));
  }

  function setRainLevel(level, { persist = true, fromUser = false } = {}) {
    const next = clampInt(level, 0, 2);
    if (next === state.rainLevel) { syncRainHud(); return; }
    state.rainLevel = next;
    if (persist) { try { localStorage.setItem(RAIN_KEY, String(next)); } catch {} }
    syncRainHud();
    if (entries.rainy.instance && typeof entries.rainy.instance.setRainLevel === 'function') {
      try { entries.rainy.instance.setRainLevel(next); } catch {}
    }
    syncAmbientTargets(500);
  }

  function bindHud() {
    if (state.rainInput) {
      const handler = () => setRainLevel(Number(state.rainInput.value), { fromUser: true });
      state.rainInput.addEventListener('input', handler);
      state.rainInput.addEventListener('change', handler);
    }
    syncRainHud();
  }

  // ── Ambient audio (local loops, gesture-gated) ──
  function ambientFile(key) { return key === 'rainy' ? '/audio/rain-loop.wav' : '/audio/night-loop.wav'; }
  function ambientTargetFor(key) {
    if (state.scene !== key) return 0;
    if (!state.interacted || state.muted || state.hidden) return 0;
    if (key === 'rainy') return RAIN_VOL[state.rainLevel];
    return NIGHT_VOL;
  }
  function ensureAmbient(key) {
    const a = state.ambient[key];
    if (a.el) return a;
    try {
      const el = new Audio(ambientFile(key));
      el.loop = true;
      el.preload = 'auto';
      el.volume = 0;
      el.setAttribute('data-ambient', key);
      a.el = el;
    } catch { a.el = null; }
    return a;
  }
  function syncAmbientTargets(dur = AMBIENT_MS) {
    for (const key of ['rainy', 'midnight']) {
      const a = state.ambient[key];
      const target = ambientTargetFor(key);
      if (target === a.to && a.el) continue;
      if (!a.el && target === 0) { a.to = 0; continue; }
      if (target > 0) ensureAmbient(key);
      const el = a.el;
      if (!el) continue;
      a.from = a.cur;
      a.to = target;
      a.t0 = performance.now();
      a.dur = dur;
      if (target > 0 && el.paused) {
        a.wantPlay = true;
        try {
          const p = el.play();
          if (p && typeof p.catch === 'function') p.catch(() => { a.wantPlay = false; });
        } catch { a.wantPlay = false; }
      }
    }
    startAmbientTicker();
  }
  function startAmbientTicker() {
    if (state.ambientTimer) return;
    state.ambientTimer = setInterval(tickAmbient, 50);
    tickAmbient();
  }
  function tickAmbient() {
    const now = performance.now();
    let active = false;
    for (const key of ['rainy', 'midnight']) {
      const a = state.ambient[key];
      const el = a.el;
      if (!el) continue;
      const rawT = a.dur > 0 ? (now - a.t0) / a.dur : 1;
      const t = clamp(rawT, 0, 1);
      const eased = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      const next = t >= 1 ? a.to : a.from + (a.to - a.from) * eased;
      a.cur = next;
      try { el.volume = clamp(next, 0, 1); } catch {}
      if (t >= 1 && a.to === 0) {
        if (!el.paused) { try { el.pause(); } catch {} }
        try { el.currentTime = 0; } catch {}
      }
      if (a.to > 0 && el.paused && a.wantPlay && state.interacted && !state.muted && !state.hidden) {
        try {
          const p = el.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {}
      }
      const fading = rawT < 1;
      const needsPlay = a.to > 0 && el.paused && state.interacted && !state.muted && !state.hidden;
      if (fading || needsPlay) active = true;
    }
    if (!active) {
      clearInterval(state.ambientTimer);
      state.ambientTimer = 0;
    }
  }
  function pauseAllAmbient() {
    for (const key of ['rainy', 'midnight']) {
      const a = state.ambient[key];
      if (a.el && !a.el.paused) { try { a.el.pause(); } catch {} }
    }
  }
  function resumeAmbientIfNeeded() {
    for (const key of ['rainy', 'midnight']) {
      const target = ambientTargetFor(key);
      const a = state.ambient[key];
      if (target > 0) {
        ensureAmbient(key);
        if (a.el && a.el.paused) {
          a.wantPlay = true;
          try { const p = a.el.play(); if (p && typeof p.catch === 'function') p.catch(() => {}); } catch {}
        }
      }
    }
    syncAmbientTargets(AMBIENT_MS);
  }

  function setMuted(muted) {
    const next = !!muted;
    if (next === state.muted) return;
    state.muted = next;
    if (next) {
      for (const key of ['rainy', 'midnight']) {
        const a = state.ambient[key];
        if (!a.el) continue;
        a.from = a.cur; a.to = 0; a.t0 = performance.now(); a.dur = 400; a.wantPlay = false;
      }
      startAmbientTicker();
    } else {
      resumeAmbientIfNeeded();
    }
  }

  // ── Visibility / gestures / observers ──
  function onFirstGesture() {
    if (state.interacted) return;
    state.interacted = true;
    window.removeEventListener('pointerdown', onFirstGesture, true);
    window.removeEventListener('keydown', onFirstGesture, true);
    window.removeEventListener('touchstart', onFirstGesture, true);
    resumeAmbientIfNeeded();
  }
  function onVisibilityChange() {
    state.hidden = !!document.hidden;
    if (state.hidden) {
      pauseAllAmbient();
      for (const key of ['rainy', 'midnight']) {
        const inst = entries[key].instance;
        if (inst) { try { inst.setPaused(true); } catch {} }
      }
    } else {
      for (const key of ['rainy', 'midnight']) {
        const inst = entries[key].instance;
        if (inst) { try { inst.setPaused(false); } catch {} }
      }
      if (state.scene && state.interacted && !state.muted) resumeAmbientIfNeeded();
      else syncAmbientTargets();
    }
  }
  function onReducedChange(e) {
    state.reduced = !!e.matches;
    for (const key of ['rainy', 'midnight']) {
      const inst = entries[key].instance;
      if (inst && typeof inst.setReduced === 'function') { try { inst.setReduced(state.reduced); } catch {} }
    }
  }

  function bindObservers() {
    const obs = new MutationObserver(() => scheduleSync());
    const app = document.querySelector('#app');
    const login = document.querySelector('#login-overlay');
    const boot = document.querySelector('#boot-overlay');
    if (app) obs.observe(app, { attributes: true, attributeFilter: ['class'] });
    if (login) obs.observe(login, { attributes: true, attributeFilter: ['class'] });
    if (boot) obs.observe(boot, { attributes: true, attributeFilter: ['class'] });
    obs.observe(body, { attributes: true, attributeFilter: ['data-scene'] });
  }

  function init() {
    cacheDom();
    if (!layers.rainy || !layers.midnight) return;
    bindHud();
    bindObservers();
    window.addEventListener('pointerdown', onFirstGesture, true);
    window.addEventListener('keydown', onFirstGesture, true);
    window.addEventListener('touchstart', onFirstGesture, true);
    document.addEventListener('visibilitychange', onVisibilityChange);
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
      if (typeof mq.addEventListener === 'function') mq.addEventListener('change', onReducedChange);
      else if (typeof mq.addListener === 'function') mq.addListener(onReducedChange);
    }
    applyPaletteToCss(null, body.dataset.scene === 'midnight' ? 'midnight' : null);
    syncScene(true);
  }

  window.SceneRenderer = {
    setTrack,
    setMuted,
    setRainLevel: (n) => setRainLevel(n, { fromUser: false }),
    refresh: () => syncScene(true),
    getState: () => ({
      scene: state.scene,
      desired: state.desired,
      rainLevel: state.rainLevel,
      muted: state.muted,
      interacted: state.interacted,
      hidden: state.hidden,
      reduced: state.reduced,
      trackKey: state.trackKey,
      visualReady: !!(state.visual && !state.visual.loading && state.visual.image),
      fallback: !!(state.visual && state.visual.fallback),
      palette: state.palette,
      ambient: {
        rainy: { cur: state.ambient.rainy.cur, to: state.ambient.rainy.to, paused: state.ambient.rainy.el ? state.ambient.rainy.el.paused : true },
        midnight: { cur: state.ambient.midnight.cur, to: state.ambient.midnight.to, paused: state.ambient.midnight.el ? state.ambient.midnight.el.paused : true },
      },
      instances: {
        rainy: !!entries.rainy.instance,
        midnight: !!entries.midnight.instance,
      },
      ready: { rainy: layers.rainy?.dataset.ready || '', midnight: layers.midnight?.dataset.ready || '' },
      fallbackReason: { rainy: layers.rainy?.dataset.fallback || '', midnight: layers.midnight?.dataset.fallback || '' },
    }),
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init, { once: true });
  } else {
    init();
  }
})();
