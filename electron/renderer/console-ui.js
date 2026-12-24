/**
 * DeepAudio Console UI — v2 电台台面交互层
 *
 * 只做 UI 绑定与展示，不修改原来的 SSE 流式链路、播放指令、TTS 队列与推荐逻辑。
 * 原有隐藏式 select / range 仍是唯一状态源，旋钮与台面控件只是读写它们。
 */
(() => {
  'use strict';

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));

  // 与 layer3-context/scene-presets.js 的 5 个场景 + default 保持一一对应
  const STATIONS = [
    { key: 'commute',  num: 1, freq: 89.4,  name: '通勤台', desc: '节奏适中 · 耐听 · 适合放空或跟唱' },
    { key: 'rainy',    num: 2, freq: 93.2,  name: '雨天台', desc: '抒情 · 后摇 · Lo-Fi · 爵士，与雨声相融' },
    { key: 'midnight', num: 3, freq: 97.8,  name: '深夜台', desc: '安静 · 情绪化 · 适合独处，避免嘈杂 EDM' },
    { key: 'workout',  num: 4, freq: 101.6, name: '燃动台', desc: '高能量 · 强节奏 · BPM 偏高' },
    { key: 'study',    num: 5, freq: 105.8, name: '专注台', desc: '无人声 · 轻音乐 · 器乐为主，不易分心' },
    { key: 'default',  num: 0, freq: 88.0,  name: '自由台', desc: '不预设场景，按你的原话自由点播' },
  ];
  const BY_KEY = Object.fromEntries(STATIONS.map(s => [s.key, s]));
  const BY_FREQ = [...STATIONS].sort((a, b) => a.freq - b.freq);

  const EXPLORE_LEVELS = [0, 30, 60, 100];
  const SAYLEN = ['brief', 'standard', 'detailed'];
  const SAYLEN_CN = { brief: '简短', standard: '标准', detailed: '详细' };
  const COUNTS = [3, 6, 9];

  const LYRIC_MODES = ['flow', 'steps', 'clusters'];
  const LYRIC_MODE_LABELS = { flow: '流式', steps: '台阶', clusters: '族群' };
  const LYRIC_MODE_META = {
    flow: { label: '流式', desc: '卡拉OK逐字 · 走带 · 前后句残影' },
    steps: { label: '台阶', desc: '居中三行 · 逐字填色 · 滚动换行' },
    clusters: { label: '族群', desc: '短语旗群 · 当前唯一高亮' },
  };

  const state = {
    muted: false,
    thinking: false,
    consoleCollapsed: false,
    dispSubFlashTimer: null,
    lastDjSub: '♪ 点播热线已就绪',
    queueBusy: false,
    lastQueueHtml: '',
    // 歌词屏
    lyricMode: 'flow',
    lyricSongId: '',
    lyricStatus: 'idle', // idle | loading | ready | none | error
    lyrics: null,
    lyricKey: '',
    lyricDirty: true,
    lyricInstant: false,
    _lyricState: null,
  };

  try {
    const savedMode = localStorage.getItem('da_lyric_mode');
    if (LYRIC_MODES.includes(savedMode)) state.lyricMode = savedMode;
  } catch {}

  const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ── 安全访问 renderer.js 的顶层全局（classic script 共享全局词法环境） ──
  function getAudioPlayer() {
    try { return typeof audioPlayer !== 'undefined' ? audioPlayer : null; } catch { return null; }
  }
  function getCurrentStatus() {
    try { return typeof currentStatus !== 'undefined' ? currentStatus : null; } catch { return null; }
  }
  function fmtDur(ms) {
    const total = Math.floor((Number(ms) || 0) / 1000);
    return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, '0')}`;
  }

  // ── Toast / 显示屏字幕 ──
  let toastTimer = null;
  function showToast(text) {
    const el = $('#toast');
    if (!el) return;
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), 1800);
  }

  function flashDispSub(text, ms = 2600) {
    const el = $('#disp-sub');
    if (!el) return;
    clearTimeout(state.dispSubFlashTimer);
    el.textContent = text;
    state.dispSubFlashTimer = setTimeout(() => {
      state.dispSubFlashTimer = null;
      el.textContent = state.lastDjSub;
    }, ms);
  }

  function updateDjSubFromChat() {
    const msgs = $$('#chat-messages .msg.dj .msg-text');
    const last = msgs.length ? (msgs[msgs.length - 1].textContent || '').trim() : '';
    if (last) {
      const oneLine = last.replace(/\s+/g, ' ');
      const snippet = oneLine.slice(0, 42);
      state.lastDjSub = `♪ DJ 播报：${snippet}${oneLine.length > 42 ? '…' : ''}`;
    } else {
      state.lastDjSub = '♪ 点播热线已就绪';
    }
    if (!state.dispSubFlashTimer) {
      const el = $('#disp-sub');
      if (el) el.textContent = state.lastDjSub;
    }
  }

  // ── 频道（场景）映射 ──
  function stationFromSelect() {
    const sel = $('#scene-select');
    return BY_KEY[sel?.value] || BY_KEY.default;
  }

  function syncSceneUI() {
    const st = stationFromSelect();
    const freqEl = $('#dispFreq');
    const stationEl = $('#dispStation');
    const tuneCap = $('#tuneCap');
    const needle = $('#console-tuner-needle');
    const knob = $('#knobTune');
    if (freqEl) freqEl.textContent = st.freq.toFixed(1);
    if (stationEl) stationEl.textContent = st.name;
    if (tuneCap) tuneCap.textContent = `${st.freq.toFixed(1)} MHz`;
    if (needle) needle.style.left = `${((st.freq - 88) / 20) * 100}%`;
    if (knob) {
      setKnobAngle(knob, knobAngleFromFrac((st.freq - 88) / 20));
      knob.setAttribute('aria-valuenow', st.freq.toFixed(1));
      knob.setAttribute('aria-valuetext', `${st.name} ${st.freq.toFixed(1)} MHz`);
    }
    $$('#channel-menu-cards .station').forEach(el => el.classList.toggle('active', el.dataset.scene === st.key));
    const csFreq = $('#cs-freq');
    if (csFreq) csFreq.textContent = st.freq.toFixed(1);
    const csName = $('#cs-name');
    if (csName) csName.textContent = st.name;
    const channelBtn = $('#btn-channel-menu');
    if (channelBtn) {
      channelBtn.title = `当前频道：FM ${st.freq.toFixed(1)} · ${st.name}（悬停切换）`;
      channelBtn.setAttribute('aria-label', `当前频道 ${st.name}，点击或悬停切换场景电台`);
    }
    $$('#console-preset-keys .pkey').forEach(el => el.classList.toggle('active', el.dataset.scene === st.key));
    $$('#console-tuner-marks .tuner-mark').forEach(el => el.classList.toggle('active', el.dataset.scene === st.key));
    updateSettingsSummary();
  }

  function setScene(key, { toast = true } = {}) {
    const sel = $('#scene-select');
    const st = BY_KEY[key];
    if (!sel || !st) return;
    if (sel.value === key) {
      syncSceneUI();
      return;
    }
    sel.value = key;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    syncSceneUI();
    if (toast) {
      showToast(`已调至 FM ${st.freq.toFixed(1)} · ${st.name}`);
      flashDispSub(`已调至 FM ${st.freq.toFixed(1)} · ${st.name} — 场景已就绪`);
    }
  }

  function tuneStep(dir) {
    const cur = BY_FREQ.findIndex(s => s.key === stationFromSelect().key);
    const next = BY_FREQ[(cur + dir + BY_FREQ.length) % BY_FREQ.length];
    setScene(next.key);
  }

  function tuneToNearestFreq(freq) {
    let nearest = STATIONS[0];
    let best = Infinity;
    for (const s of STATIONS) {
      const d = Math.abs(s.freq - freq);
      if (d < best) { best = d; nearest = s; }
    }
    setScene(nearest.key);
  }

  // ── 旋钮角度 ──
  function setKnobAngle(el, angle) {
    if (el) el.style.setProperty('--angle', `${angle.toFixed(1)}deg`);
  }
  function knobAngleFromFrac(frac) {
    return -132 + Math.max(0, Math.min(1, frac)) * 264;
  }

  // ── 参数选择器与旋钮同步 ──
  function syncExploreKnob() {
    const sel = $('#explore-select');
    const raw = parseInt(sel?.value, 10);
    const idx = Math.max(0, EXPLORE_LEVELS.indexOf(Number.isFinite(raw) ? raw : EXPLORE_LEVELS[0]));
    const val = EXPLORE_LEVELS[idx];
    const knob = $('#knobExplore');
    setKnobAngle(knob, knobAngleFromFrac(val / 100));
    if (knob) {
      knob.setAttribute('aria-valuenow', String(val));
      knob.setAttribute('aria-valuetext', `探索度 ${val}`);
    }
    const cap = $('#capExplore');
    if (cap) cap.textContent = String(val);
  }

  function syncSayKnob() {
    const sel = $('#saylen-select');
    const val = SAYLEN.includes(sel?.value) ? sel.value : 'standard';
    const idx = Math.max(0, SAYLEN.indexOf(val));
    const knob = $('#knobSay');
    setKnobAngle(knob, knobAngleFromFrac(idx / 2));
    if (knob) {
      knob.setAttribute('aria-valuenow', String(idx));
      knob.setAttribute('aria-valuetext', `讲解长度 ${SAYLEN_CN[val]}`);
    }
    const cap = $('#capSay');
    if (cap) cap.textContent = SAYLEN_CN[val];
  }

  function syncCountKnob() {
    const sel = $('#rec-count-select');
    const val = parseInt(sel?.value, 10) || COUNTS[0];
    const idx = Math.max(0, COUNTS.indexOf(val));
    const count = COUNTS[idx];
    const knob = $('#knobCount');
    setKnobAngle(knob, knobAngleFromFrac(idx / 2));
    if (knob) {
      knob.setAttribute('aria-valuenow', String(idx));
      knob.setAttribute('aria-valuetext', `推荐数量 ${count} 首`);
    }
    const cap = $('#capCount');
    if (cap) cap.textContent = `${count} 首`;
  }

  function syncVolumeKnob() {
    const range = $('#volume-slider');
    const val = Math.max(0, Math.min(100, Math.round(Number(range?.value) || 0)));
    const knob = $('#knobVol');
    // 静音时指针归零，与静音拨杆保持同一个物理语义；解除静音后回到原音量
    setKnobAngle(knob, knobAngleFromFrac(state.muted ? 0 : val / 100));
    if (knob) {
      knob.classList.toggle('muted', state.muted);
      knob.setAttribute('aria-valuenow', String(val));
      knob.setAttribute('aria-valuetext', state.muted ? `音量 ${val}（已静音）` : `音量 ${val}`);
    }
    const cap = $('#capVol');
    if (cap) cap.textContent = state.muted ? '静音' : String(val);
  }

  function updateSettingsSummary() {
    const el = $('#console-settings-summary');
    if (!el) return;
    const st = stationFromSelect();
    const exploreSel = $('#explore-select');
    const exploreVal = Number.isFinite(parseInt(exploreSel?.value, 10)) ? parseInt(exploreSel.value, 10) : 0;
    const saySel = $('#saylen-select');
    const sayLabel = SAYLEN_CN[saySel?.value] || '标准';
    const countSel = $('#rec-count-select');
    const count = parseInt(countSel?.value, 10) || COUNTS[0];
    el.textContent = `${count} 首 · ${st.name} · 探索 ${exploreVal} · ${sayLabel}`;
  }

  function syncAllControls() {
    syncSceneUI();
    syncExploreKnob();
    syncSayKnob();
    syncCountKnob();
    syncVolumeKnob();
    updateSettingsSummary();
  }

  // ── 控件事件：原生 select / range 仍是状态源 ──
  function bindNativeControls() {
    // scene 变更（包括 E2E page.select / 键盘 / 外部脚本）同步台面
    $('#scene-select')?.addEventListener('change', syncSceneUI);
    $('#explore-select')?.addEventListener('change', () => { syncExploreKnob(); updateSettingsSummary(); });
    $('#saylen-select')?.addEventListener('change', () => { syncSayKnob(); updateSettingsSummary(); });
    $('#rec-count-select')?.addEventListener('change', () => { syncCountKnob(); updateSettingsSummary(); });
    $('#volume-slider')?.addEventListener('input', () => {
      if (state.muted) setMuted(false, { silent: true });
      syncVolumeKnob();
    });
    // 原有 TTS / 自动续播点击会由 renderer.js 更新按钮状态；这里追加同步（不拦截原逻辑）
    $('#btn-tts-toggle')?.addEventListener('click', () => {
      if (state.muted) { /* no-op */ }
      updateSettingsSummary();
    });
    $('#btn-radio-continue')?.addEventListener('click', () => {
      scheduleQueueRefresh();
    });
  }

  // ── 旋钮交互（拖拽 / 滚轮 / 点击 / 键盘） ──
  function bindKnob(el, { step, click, threshold = 16 }) {
    if (!el) return;
    let drag = null;
    el.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      try { el.setPointerCapture(e.pointerId); } catch {}
      drag = { lastY: e.clientY, acc: 0, moved: false };
      el.classList.add('grabbing');
    });
    el.addEventListener('pointermove', e => {
      if (!drag) return;
      const dy = drag.lastY - e.clientY;
      drag.lastY = e.clientY;
      drag.acc += dy;
      if (Math.abs(dy) > 0.5) drag.moved = true;
      while (Math.abs(drag.acc) >= threshold) {
        const dir = drag.acc > 0 ? 1 : -1;
        drag.acc -= dir * threshold;
        step(dir);
      }
    });
    const endDrag = () => {
      if (!drag) return;
      el.classList.remove('grabbing');
      if (!drag.moved) click();
      drag = null;
    };
    el.addEventListener('pointerup', endDrag);
    el.addEventListener('pointercancel', endDrag);
    el.addEventListener('wheel', e => {
      e.preventDefault();
      step(e.deltaY < 0 ? 1 : -1);
    }, { passive: false });
    el.addEventListener('keydown', e => {
      if (e.key === 'ArrowUp' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); step(1); }
      else if (e.key === 'ArrowDown' || e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); step(-1); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); click(); }
    });
  }

  function cycleSelect(sel, values, dir) {
    if (!sel) return;
    const cur = values.indexOf(sel.value);
    const idx = cur < 0 ? 0 : (cur + dir + values.length) % values.length;
    sel.value = values[idx];
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    // fallback if no change event (value already same)
    if (sel.id === 'explore-select') syncExploreKnob();
    if (sel.id === 'saylen-select') syncSayKnob();
    if (sel.id === 'rec-count-select') syncCountKnob();
    updateSettingsSummary();
  }

  function changeVolume(delta) {
    const range = $('#volume-slider');
    if (!range) return;
    const cur = Math.round(Number(range.value) || 0);
    const next = Math.max(0, Math.min(100, cur + delta));
    if (next === cur) return;
    range.value = String(next);
    range.dispatchEvent(new Event('input', { bubbles: true }));
    // 原有 renderer listener 已更新 audioPlayer.volume 与 localStorage；这里同步 UI 兜底
    syncVolumeKnob();
  }

  function renderStationControls() {
    const cards = $('#channel-menu-cards');
    if (cards) {
      cards.innerHTML = STATIONS.filter(s => s.num).map(s => `
        <button type="button" class="station" data-scene="${s.key}" title="调至 ${s.name} · ${s.freq.toFixed(1)} MHz · ${s.desc}">
          <span class="st-top">
            <span class="st-num">${s.num}</span>
            <span class="st-freq">${s.freq.toFixed(1)}<small>MHz</small></span>
          </span>
          <span class="st-name">${s.name}</span>
          <span class="st-desc">${s.desc}</span>
        </button>`).join('');
    }
    const pkeys = $('#console-preset-keys');
    if (pkeys) {
      pkeys.innerHTML = STATIONS.filter(s => s.num).map(s => `
        <button type="button" class="pkey" data-scene="${s.key}" title="${s.name} · ${s.freq.toFixed(1)} MHz" aria-label="预设 ${s.num}：${s.name}">${s.num}</button>`).join('');
    }
    const marks = $('#console-tuner-marks');
    if (marks) {
      marks.innerHTML = STATIONS.filter(s => s.num).map(s => {
        const pct = ((s.freq - 88) / 20) * 100;
        return `<button type="button" class="tuner-mark" data-scene="${s.key}" style="left:${pct.toFixed(2)}%" title="${s.name} · ${s.freq.toFixed(1)} MHz"><span>${s.name}</span><i></i></button>`;
      }).join('');
    }
  }

  let _channelPopTimer = null;
  let _channelHoverGuardUntil = 0;
  function setChannelMenuOpen(open) {
    const sw = $('#channel-switcher');
    const btn = $('#btn-channel-menu');
    if (!sw) return;
    sw.classList.toggle('open', !!open);
    if (btn) btn.setAttribute('aria-expanded', String(!!open));
  }
  function bindChannelMenu() {
    const sw = $('#channel-switcher');
    const btn = $('#btn-channel-menu');
    if (!sw || !btn) return;
    const canHover = window.matchMedia && window.matchMedia('(hover: hover)').matches;
    btn.addEventListener('click', e => {
      e.stopPropagation();
      if (canHover) setChannelMenuOpen(true);
      else setChannelMenuOpen(!sw.classList.contains('open'));
    });
    if (canHover) {
      sw.addEventListener('mouseenter', () => {
        // 面板收起/展开时布局整体左移/右移，静止的鼠标可能被动落到频道按钮上；
        // 短暂忽略由此产生的 hover 展开，避免收起瞬间弹出频道浮层。
        if (Date.now() < _channelHoverGuardUntil) return;
        clearTimeout(_channelPopTimer);
        setChannelMenuOpen(true);
      });
      sw.addEventListener('mouseleave', () => {
        clearTimeout(_channelPopTimer);
        _channelPopTimer = setTimeout(() => setChannelMenuOpen(false), 140);
      });
    }
    document.addEventListener('click', e => {
      if (!sw.contains(e.target)) setChannelMenuOpen(false);
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') setChannelMenuOpen(false);
    });
  }

  function bindStationControls() {
    $('#channel-menu-cards')?.addEventListener('click', e => {
      const btn = e.target.closest('.station');
      if (!btn) return;
      setScene(btn.dataset.scene);
      setChannelMenuOpen(false);
    });
    $('#console-preset-keys')?.addEventListener('click', e => {
      const btn = e.target.closest('.pkey');
      if (btn) setScene(btn.dataset.scene);
    });
    $('#console-tuner-marks')?.addEventListener('click', e => {
      const btn = e.target.closest('.tuner-mark');
      if (!btn) return;
      e.stopPropagation();
      setScene(btn.dataset.scene);
    });
    $('#console-tuner')?.addEventListener('click', e => {
      if (e.target.closest('.tuner-mark')) return;
      const scale = e.currentTarget.querySelector('.tuner-scale');
      if (!scale) return;
      const rect = scale.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      tuneToNearestFreq(88 + frac * 20);
    });

    bindKnob($('#knobTune'), {
      threshold: 22,
      step: dir => tuneStep(dir),
      click: () => tuneStep(1),
    });
    bindKnob($('#knobVol'), {
      threshold: 8,
      step: dir => changeVolume(dir * 5),
      click: () => changeVolume(10),
    });
    bindKnob($('#knobExplore'), {
      threshold: 18,
      step: dir => cycleSelect($('#explore-select'), EXPLORE_LEVELS.map(String), dir),
      click: () => cycleSelect($('#explore-select'), EXPLORE_LEVELS.map(String), 1),
    });
    bindKnob($('#knobSay'), {
      threshold: 18,
      step: dir => cycleSelect($('#saylen-select'), SAYLEN, dir),
      click: () => cycleSelect($('#saylen-select'), SAYLEN, 1),
    });
    bindKnob($('#knobCount'), {
      threshold: 18,
      step: dir => cycleSelect($('#rec-count-select'), COUNTS.map(String), dir),
      click: () => cycleSelect($('#rec-count-select'), COUNTS.map(String), 1),
    });
  }

  // ── 静音模式（新功能：音乐 Web Audio mute 级 + TTS 静音） ──
  function setMuted(muted, { silent = false } = {}) {
    state.muted = !!muted;
    const audioPlayer = getAudioPlayer();
    try { if (audioPlayer) audioPlayer.muted = state.muted; } catch {}
    try {
      if (typeof muteGainNode !== 'undefined' && muteGainNode) {
        muteGainNode.gain.value = state.muted ? 0 : 1;
      }
    } catch {}
    try {
      if (typeof _ttsAudio !== 'undefined' && _ttsAudio && typeof _ttsAudio.muted !== 'undefined') {
        _ttsAudio.muted = state.muted;
      }
    } catch {}
    if (state.muted) {
      try {
        if (window.speechSynthesis && typeof window.speechSynthesis.cancel === 'function') {
          window.speechSynthesis.cancel();
        }
      } catch {}
    }
    const btn = $('#btn-mute');
    if (btn) {
      btn.classList.toggle('on', state.muted);
      btn.classList.toggle('off', !state.muted);
      btn.setAttribute('aria-pressed', String(state.muted));
      btn.title = state.muted ? '取消静音 (M)' : '静音 (M)';
    }
    syncVolumeKnob();
    if (!silent) showToast(state.muted ? '已静音' : '已取消静音');
  }

  function toggleMute() {
    setMuted(!state.muted);
  }

  // ── 左侧电台台面收起/展开（ZCode 式切换面板，v3.12.1） ──
  const CONSOLE_COLLAPSED_KEY = 'da_console_collapsed';

  function setConsoleCollapsed(collapsed, { persist = false, silent = true, focusBtn = false } = {}) {
    state.consoleCollapsed = !!collapsed;
    _channelHoverGuardUntil = Date.now() + 450;
    const app = $('#app');
    const btn = $('#btn-toggle-console');
    if (app) app.classList.toggle('console-collapsed', state.consoleCollapsed);
    if (btn) {
      btn.setAttribute('aria-expanded', String(!state.consoleCollapsed));
      btn.setAttribute('aria-label', state.consoleCollapsed ? '展开左侧电台台面（Ctrl+Alt+B）' : '收起左侧电台台面（Ctrl+Alt+B）');
      btn.classList.toggle('is-collapsed', state.consoleCollapsed);
      if (focusBtn) { try { btn.focus({ preventScroll: true }); } catch { btn.focus(); } }
    }
    if (state.consoleCollapsed) {
      setChannelMenuOpen(false);
      setLyricModeMenuOpen(false);
    }
    if (persist) {
      try { localStorage.setItem(CONSOLE_COLLAPSED_KEY, state.consoleCollapsed ? '1' : '0'); } catch {}
    }
    if (!silent) showToast(state.consoleCollapsed ? '已收起电台台面' : '已展开电台台面');
  }

  function toggleConsoleCollapsed() {
    setConsoleCollapsed(!state.consoleCollapsed, { persist: true, silent: false, focusBtn: true });
  }

  function initConsoleCollapse() {
    let saved = false;
    try { saved = localStorage.getItem(CONSOLE_COLLAPSED_KEY) === '1'; } catch {}
    setConsoleCollapsed(saved, { persist: false, silent: true });
    $('#btn-toggle-console')?.addEventListener('click', toggleConsoleCollapsed);
    // 全局快捷键：Ctrl+Alt+B（与 ZCode 切换面板一致；输入框内也可用）
    window.addEventListener('keydown', e => {
      if (!e.ctrlKey || !e.altKey || e.metaKey || e.shiftKey) return;
      if (e.code !== 'KeyB' && String(e.key || '').toLowerCase() !== 'b') return;
      if (e.repeat) return;
      if ($('#app')?.classList.contains('hidden')) return;
      e.preventDefault();
      e.stopPropagation();
      toggleConsoleCollapsed();
    }, true);
  }

  // ── 电台 ⇄ 节目手记 定位跳转（两者始终同时展示，不做互斥隐藏） ──
  function jumpToSection(which) {
    if (which === 'console' && state.consoleCollapsed) {
      setConsoleCollapsed(false, { persist: true, silent: true });
    }
    const target = which === 'console' ? $('.console') : $('.main');
    if (!target) return;
    target.classList.remove('view-focus');
    void target.offsetWidth;
    target.classList.add('view-focus');
    setTimeout(() => target.classList.remove('view-focus'), 850);
    try { target.scrollIntoView({ block: 'start', behavior: reduceMotion ? 'auto' : 'smooth' }); } catch {}
    showToast(which === 'console' ? '电台台面' : '节目手记');
  }

  // ── Now Playing / ON AIR 三态（待机灰 / 播放绿 / LLM 编排中琥珀呼吸） ──
  function updateOnAirState() {
    const onAir = $('#on-air');
    const status = getCurrentStatus();
    const audioPlayer = getAudioPlayer();
    const playing = !!(status && status.state === 'playing' && audioPlayer && !audioPlayer.paused);
    const mode = state.thinking ? 'thinking' : (playing ? 'playing' : 'standby');
    if (onAir) {
      onAir.classList.toggle('off', mode === 'standby');
      onAir.classList.toggle('playing', mode === 'playing');
      onAir.classList.toggle('thinking', mode === 'thinking');
      const label = onAir.querySelector('b');
      if (label) label.textContent = mode === 'thinking' ? 'TUNING' : mode === 'playing' ? 'ON AIR' : 'STANDBY';
      onAir.setAttribute('aria-label', mode === 'thinking' ? 'DeepAudio 正在编排节目' : mode === 'playing' ? '正在播放' : '待机');
    }
    const disp = $('.display');
    if (disp) {
      disp.classList.toggle('is-standby', mode === 'standby');
      disp.classList.toggle('is-thinking', mode === 'thinking');
      disp.classList.toggle('is-playing', mode === 'playing');
    }
    const nowMode = $('#now-mode-text');
    if (nowMode) {
      nowMode.textContent = mode === 'thinking' ? 'TUNING' : mode === 'playing' ? 'NOW PLAYING' : 'READY';
    }
  }

  function setThinking(on) {
    const next = !!on;
    if (state.thinking === next) return;
    state.thinking = next;
    updateOnAirState();
  }

  // ── Now Playing / ON AIR / 显示窗 / 歌词 ──
  function syncNowPlayingState(s) {
    const len = $('#track-len');
    if (len) {
      const audioPlayer = getAudioPlayer();
      const d = s?.current?.duration_ms || (audioPlayer && Number.isFinite(audioPlayer.duration) ? audioPlayer.duration * 1000 : 0);
      len.textContent = d > 0 ? fmtDur(d) : '--:--';
    }
    const trackId = String(s?.current?.song_id || '');
    if (trackId !== state.lyricSongId) {
      loadLyricsForSong(trackId, s?.current || null);
    }
    updateOnAirState();
  }

  // ── 歌词共享引擎：LRC 解析 / 时序状态机 / 流式·台阶·族群渲染器 ──
  const LYRIC_CACHE = new Map();
  let lyricRequestSeq = 0;
  const LYRIC_CREDIT_RE = /^(作词|作曲|编曲|制作人?|监制|出品|发行|录音|混音|母带|木?吉他|贝斯|鼓|弦乐|和声|配唱|人声|OP|SP)\s*[:：]/i;

  function splitPhrases(text) {
    const parts = String(text).match(/[^，。！？；、,.!?;…]+[，。！？；、,.!?;…]*/g);
    return (parts && parts.length ? parts : [text]).map(s => s.trim()).filter(Boolean);
  }

  function parseLyric(raw) {
    const text = String(raw || '').replace(/\r/g, '');
    if (!text) return { lines: [], phrases: [], singingTotal: 0 };
    const rawLines = text.split('\n');
    const timed = [];

    for (const rawLine of rawLines) {
      const tags = [...rawLine.matchAll(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g)];
      const content = rawLine.replace(/\[[^\]]*\]/g, '').trim();
      if (!tags.length || !content) continue;
      if (/^\/\//.test(content)) continue;
      for (const m of tags) {
        const min = parseInt(m[1], 10) || 0;
        const sec = parseInt(m[2], 10) || 0;
        const fracRaw = m[3] || '';
        const frac = fracRaw ? parseInt(fracRaw, 10) / Math.pow(10, fracRaw.length) : 0;
        timed.push({ t: min * 60 + sec + frac, text: content });
      }
    }
    timed.sort((a, b) => a.t - b.t);
    const lines = [];
    for (const item of timed) {
      const prev = lines[lines.length - 1];
      if (prev && Math.abs(prev.t - item.t) < 0.001 && prev.text === item.text) continue;
      lines.push({ ...item });
    }

    let singingCount = 0;
    const phrases = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const next = lines[i + 1];
      const gap = next && next.t > line.t + 0.05 ? next.t - line.t : 0;
      line.credit = LYRIC_CREDIT_RE.test(line.text);
      line.chars = Array.from(line.text);
      line.charCount = line.chars.length;
      const est = Math.max(2.0, Math.min(8, line.charCount * 0.32 + 0.8));
      // 普通行用完整句间时长做逐字填色；只有超长空档（>12s）才提前收束进入间奏
      const useDur = gap > 0 ? (gap > 12 ? Math.min(gap, est) : gap) : est;
      line.start = line.t;
      line.end = line.t + Math.max(0.35, useDur);
      line.singingIndex = line.credit ? -1 : singingCount++;
      line.phrases = [];

      const parts = splitPhrases(line.text);
      const total = Math.max(1, line.charCount);
      const range = Math.max(0.35, line.end - line.start);
      let acc = 0;
      for (const part of parts) {
        const plen = Math.max(1, Array.from(part).length);
        const pStart = line.start + (acc / total) * range;
        acc += plen;
        const pEnd = line.start + (acc / total) * range;
        const phrase = {
          t: pStart,
          end: Math.max(pStart + 0.1, pEnd),
          text: part,
          lineIndex: i,
          credit: line.credit,
        };
        line.phrases.push(phrase);
        phrases.push(phrase);
      }
    }
    phrases.sort((a, b) => a.t - b.t);
    return { lines, phrases, singingTotal: singingCount };
  }

  function lyricPlaceholder(status) {
    if (status === 'loading') return '<div class="lyrics-empty is-loading">♪ 正在获取歌词…</div>';
    if (status === 'instrumental') return '<div class="lyrics-empty">纯音乐 · 请欣赏</div>';
    if (status === 'error') return '<div class="lyrics-empty">歌词加载失败 · 先听旋律</div>';
    if (status === 'none') return '<div class="lyrics-empty">暂无歌词 · 此刻交给旋律</div>';
    return '<div class="lyrics-empty">♪ 点播一首歌，歌词会在这里流动</div>';
  }

  function lyricTimeNow() {
    const ap = getAudioPlayer();
    return ap && Number.isFinite(ap.currentTime) ? ap.currentTime : 0;
  }

  function getLyricState(ct) {
    const data = state.lyrics;
    const lines = data?.lines || [];
    if (!lines.length) return null;
    const t = Number.isFinite(ct) ? ct : 0;
    let idx = 0;
    for (let i = 0; i < lines.length; i++) {
      if (lines[i].t <= t + 0.08) idx = i;
      else break;
    }
    const line = lines[idx];
    const next = lines[idx + 1] || null;
    let phase = line.credit ? 'credit' : 'singing';
    if (t < line.t - 0.12) phase = 'interlude';
    else if (t > line.end + 0.35 && (!next || next.t - t > 0.5)) phase = 'interlude';
    const range = Math.max(0.3, line.end - line.start);
    const progress = line.credit ? 0 : Math.max(0, Math.min(1, (t - line.start) / range));

    const phrases = data.phrases || [];
    let pIdx = 0;
    for (let i = 0; i < phrases.length; i++) {
      if (phrases[i].t <= t + 0.08) pIdx = i;
      else break;
    }
    const phrase = phrases[pIdx] || null;
    const phraseProgress = phrase
      ? Math.max(0, Math.min(1, (t - phrase.t) / Math.max(0.2, phrase.end - phrase.t)))
      : 0;

    return {
      index: idx,
      line,
      prevLine: lines[idx - 1] || null,
      nextLine: next,
      phase,
      progress,
      singingIndex: line.credit ? -1 : line.singingIndex,
      singingTotal: data.singingTotal || 0,
      phrases,
      phraseIndex: pIdx,
      phrase,
      phraseProgress,
    };
  }

  function seekLyricTo(seconds, { force = true } = {}) {
    const ap = getAudioPlayer();
    if (!ap) return;
    const maxDur = Number.isFinite(ap.duration) && ap.duration > 0 ? ap.duration : null;
    let t = Math.max(0, Number(seconds) || 0);
    if (maxDur) t = Math.min(t, Math.max(0, maxDur - 0.05));
    try { ap.currentTime = t; } catch { return; }
    const cs = getCurrentStatus();
    if (cs && cs.current) cs.position_ms = t * 1000;
    const pf = $('#progress-fill');
    if (pf && maxDur) pf.style.width = ((t / maxDur) * 100) + '%';
    const pt = $('#progress-time');
    if (pt) pt.textContent = fmtDur(t * 1000);
    if (force) {
      state.lyricKey = '';
      state.lyricDirty = true;
      state.lyricInstant = true;
      updateLyricNow(true);
    } else {
      updateLyricNow(false);
    }
  }

  let _lyricRefs = null;
  let _lastLyricTick = 0;
  let _lastStructLine = -1;
  let _lastStructPhrase = -1;
  let _lyricScrub = null;
  let _lyricClickSuppressUntil = 0;
  let _lyricModeMenuOpen = false;

  function lyricStateKey(ls) {
    if (state.lyricMode === 'clusters') {
      return `clusters:${state.lyricSongId}:${ls.phase}:${ls.phraseIndex}:${ls.phrase?.text || ''}`;
    }
    return `${state.lyricMode}:${state.lyricSongId}:${ls.phase}:${ls.index}:${ls.line?.text || ''}`;
  }

  function renderLyricPlaceholder() {
    const body = $('#lyrics-body');
    if (!body) return;
    _lyricRefs = null;
    body.innerHTML = lyricPlaceholder(state.lyricStatus);
  }

  function renderLyricsStructure(ls, { instant = false, animate = false, lineChanged = false, phraseChanged = false } = {}) {
    const body = $('#lyrics-body');
    if (!body) return;
    _lyricRefs = null;
    const mode = state.lyricMode;

    // 间奏共享状态机（族群保留旗群展示）
    if (ls.phase === 'interlude' && mode !== 'clusters') {
      const next = ls.nextLine;
      body.innerHTML = `<div class="lyrics-interlude">
        <span class="li-main">· 间奏 ·</span>
        ${next ? `<span class="li-next">${esc(next.text)}</span>` : ''}
      </div>`;
      return;
    }

    if (mode === 'steps') {
      if (ls.phase === 'credit') {
        body.innerHTML = `<div class="lyrics-stack is-credit"><div class="ls-credit">${esc(ls.line.text)}</div></div>`;
        return;
      }
      const row = (l, cls) => {
        if (!l) return '';
        if (cls === 'current') {
          return `<div class="ls-row current" data-t="${l.start}" title="点击回到本句开头">
            <span class="ls-current-line">
              <i class="ls-tri" aria-hidden="true"></i>
              <span class="k-wrap" id="lyric-kwrap"><span class="k-base">${esc(l.text)}</span><span class="k-fill" aria-hidden="true">${esc(l.text)}</span></span>
            </span>
          </div>`;
        }
        return `<div class="ls-row ${cls}" data-t="${l.start}" title="点击跳到本句">${esc(l.text)}</div>`;
      };
      const scrollCls = animate && lineChanged && !reduceMotion ? ' scroll-in' : '';
      body.innerHTML = `<div class="lyrics-stack${scrollCls}${reduceMotion ? ' reduced' : ''}">
        ${row(ls.prevLine, 'prev')}${row(ls.line, 'current')}${row(ls.nextLine, 'next')}
      </div>`;
      const wrap = $('#lyric-kwrap');
      if (wrap) {
        _lyricRefs = {
          mode: 'steps',
          wrap,
          kFill: wrap.querySelector('.k-fill'),
          tri: body.querySelector('.ls-tri'),
        };
      }
      return;
    }

    if (mode === 'clusters') {
      const phrases = ls.phrases || [];
      if (!phrases.length) {
        body.innerHTML = lyricPlaceholder(ls.line?.credit ? 'none' : state.lyricStatus);
        return;
      }
      const idx = Math.max(0, Math.min(phrases.length - 1, ls.phraseIndex));
      const start = Math.max(0, idx - 1);
      const end = Math.min(phrases.length, idx + 4);
      const slice = phrases.slice(start, end);
      const flags = slice.map((p, k) => {
        const realIdx = start + k;
        let cls = 'lc-flag';
        if (p.credit) cls += ' credit';
        if (realIdx < idx) cls += ' past';
        else if (realIdx === idx) cls += p.credit ? ' current is-credit' : ' current';
        else if (realIdx === idx + 1) cls += ' upcoming';
        else cls += ' later';
        if (animate && phraseChanged && realIdx === idx && !p.credit) cls += ' pop';
        if (realIdx === idx && !p.credit) {
          return `<button type="button" class="${cls}" data-t="${p.t}" title="点击跳到此处">
            <span class="k-wrap" id="lyric-kwrap"><span class="k-base">${esc(p.text)}</span><span class="k-fill" aria-hidden="true">${esc(p.text)}</span></span>
          </button>`;
        }
        return `<button type="button" class="${cls}" data-t="${p.t}" title="点击跳到此处">${esc(p.text)}</button>`;
      }).join('');
      body.innerHTML = `<div class="lyrics-clusters${reduceMotion ? ' reduced' : ''}"><div class="lc-tape" id="lc-tape">${flags}</div></div>`;
      const wrap = $('#lyric-kwrap');
      _lyricRefs = {
        mode: 'clusters',
        wrap,
        kFill: wrap ? wrap.querySelector('.k-fill') : null,
        tape: $('#lc-tape'),
      };
      return;
    }

    // flow
    if (ls.phase === 'credit') {
      body.innerHTML = `<div class="lyrics-flow is-credit">
        <div class="lf-counter">--/${String(ls.singingTotal || 0).padStart(2, '0')}</div>
        <div class="lf-credit">${esc(ls.line.text)}</div>
        ${ls.nextLine ? `<div class="lf-ghost next">${esc(ls.nextLine.text)}</div>` : ''}
      </div>`;
      return;
    }
    body.innerHTML = `<div class="lyrics-flow${reduceMotion ? ' reduced' : ''}" data-flow>
      <div class="lf-counter">${String((ls.singingIndex >= 0 ? ls.singingIndex : 0) + 1).padStart(2, '0')}/${String(ls.singingTotal || 0).padStart(2, '0')}</div>
      ${ls.prevLine ? `<div class="lf-ghost prev">${esc(ls.prevLine.text)}</div>` : ''}
      ${ls.nextLine ? `<div class="lf-ghost next">${esc(ls.nextLine.text)}</div>` : ''}
      <div class="lf-tape" id="lf-tape"><div class="k-wrap" id="lyric-kwrap"><span class="k-base">${esc(ls.line.text)}</span><span class="k-fill" aria-hidden="true">${esc(ls.line.text)}</span></div></div>
      <i class="lf-playhead" aria-hidden="true"></i>
    </div>`;
    const wrap = $('#lyric-kwrap');
    const tape = $('#lf-tape');
    if (wrap && tape) {
      _lyricRefs = {
        mode: 'flow',
        wrap,
        kFill: wrap.querySelector('.k-fill'),
        tape,
        textW: Math.max(1, wrap.getBoundingClientRect().width),
        stageW: Math.max(1, body.clientWidth),
      };
    }
  }

  function updateLyricProgress(ls) {
    const refs = _lyricRefs;
    if (!refs) return;
    const p = refs.mode === 'clusters'
      ? Math.max(0, Math.min(1, ls.phraseProgress || 0))
      : Math.max(0, Math.min(1, ls.progress || 0));
    const pPct = (p * 100).toFixed(2) + '%';
    const glow = (0.72 + 0.28 * Math.sin(p * Math.PI)).toFixed(2);
    if (refs.wrap) {
      refs.wrap.style.setProperty('--p', pPct);
      refs.wrap.style.setProperty('--glow', glow);
    }
    if (refs.mode === 'flow') {
      if (!reduceMotion && refs.tape) {
        const phX = (refs.stageW || 1) * 0.4;
        const x = phX - p * (refs.textW || 1);
        refs.tape.style.transform = `translate3d(${x.toFixed(2)}px, -50%, 0)`;
      }
    } else if (refs.mode === 'steps') {
      if (refs.tri && !reduceMotion) {
        refs.tri.style.setProperty('--pulse', (0.86 + 0.14 * Math.abs(Math.sin(p * Math.PI * 4))).toFixed(2));
      }
    } else if (refs.mode === 'clusters') {
      if (refs.tape && !reduceMotion) {
        refs.tape.style.transform = `translate3d(${(-p * 6).toFixed(2)}px, 0, 0)`;
      }
    }
  }

  function updateLyricNow(force = false) {
    const body = $('#lyrics-body');
    if (!body) return;
    if (state.lyricStatus !== 'ready' || !state.lyrics?.lines?.length) {
      const key = `placeholder:${state.lyricStatus}`;
      if (force || state.lyricKey !== key) {
        state.lyricKey = key;
        renderLyricPlaceholder();
      }
      return;
    }
    const ls = getLyricState(lyricTimeNow());
    if (!ls) return;
    state._lyricState = ls;
    const key = lyricStateKey(ls);
    const instant = state.lyricInstant;
    if (force || state.lyricDirty || key !== state.lyricKey) {
      state.lyricKey = key;
      state.lyricDirty = false;
      state.lyricInstant = false;
      const animate = !instant && !reduceMotion;
      const lineChanged = ls.index !== _lastStructLine && _lastStructLine >= 0;
      const phraseChanged = ls.phraseIndex !== _lastStructPhrase && _lastStructPhrase >= 0;
      _lastStructLine = ls.index;
      _lastStructPhrase = ls.phraseIndex;
      renderLyricsStructure(ls, { instant, animate, lineChanged, phraseChanged });
    }
    updateLyricProgress(ls);
  }

  function renderLyrics(force = true) {
    syncLyricModeUI();
    if (state.lyricStatus !== 'ready' || !state.lyrics?.lines?.length) {
      state.lyricKey = '';
      state.lyricDirty = false;
      renderLyricPlaceholder();
      return;
    }
    state.lyricDirty = true;
    if (force) updateLyricNow(true);
  }

  function lyricFrame(now) {
    if (now - _lastLyricTick < 33) return;
    _lastLyricTick = now;
    if (state.lyricStatus === 'ready' && state.lyrics?.lines?.length) {
      updateLyricNow(false);
    }
  }

  function lyricLoop(now) {
    requestAnimationFrame(lyricLoop);
    lyricFrame(now);
  }

  function bindLyricInteractions() {
    const stage = $('#lyrics-stage');
    if (!stage) return;

    stage.addEventListener('click', e => {
      if (Date.now() < _lyricClickSuppressUntil) return;
      const ls = state._lyricState || getLyricState(lyricTimeNow());
      if (!ls) return;
      if (state.lyricMode === 'clusters') {
        const flag = e.target.closest('.lc-flag');
        if (flag && flag.dataset.t != null) seekLyricTo(Number(flag.dataset.t));
        return;
      }
      if (state.lyricMode === 'steps') {
        const row = e.target.closest('.ls-row');
        if (row && row.dataset.t != null) seekLyricTo(Number(row.dataset.t));
        return;
      }
      if (ls.phase !== 'singing' || !ls.line || ls.line.credit) return;
      const wrap = $('#lyric-kwrap');
      if (!wrap) return;
      const rect = wrap.getBoundingClientRect();
      if (!rect.width) return;
      const frac = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      seekLyricTo(ls.line.start + frac * (ls.line.end - ls.line.start));
    });

    stage.addEventListener('pointerdown', e => {
      if (e.button !== 0 || state.lyricMode !== 'flow') return;
      const ls = state._lyricState || getLyricState(lyricTimeNow());
      if (!ls || ls.phase !== 'singing' || !ls.line || ls.line.credit) return;
      const refs = _lyricRefs;
      if (!refs || refs.mode !== 'flow' || !refs.wrap) return;
      const rect = refs.wrap.getBoundingClientRect();
      const startProgress = (rect.width && e.clientX >= rect.left && e.clientX <= rect.right)
        ? (e.clientX - rect.left) / rect.width
        : ls.progress;
      _lyricScrub = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startProgress,
        lineStart: ls.line.start,
        lineRange: Math.max(0.3, ls.line.end - ls.line.start),
        textW: Math.max(1, refs.textW || rect.width),
        moved: false,
      };
      try { stage.setPointerCapture(e.pointerId); } catch {}
      e.preventDefault();
    });
    stage.addEventListener('pointermove', e => {
      if (!_lyricScrub) return;
      const dx = e.clientX - _lyricScrub.startX;
      if (Math.abs(dx) > 3) _lyricScrub.moved = true;
      const p = Math.max(0, Math.min(1, _lyricScrub.startProgress + dx / _lyricScrub.textW));
      seekLyricTo(_lyricScrub.lineStart + p * _lyricScrub.lineRange, { force: false });
    });
    const endScrub = () => {
      if (!_lyricScrub) return;
      const moved = _lyricScrub.moved;
      _lyricScrub = null;
      if (moved) _lyricClickSuppressUntil = Date.now() + 150;
    };
    stage.addEventListener('pointerup', endScrub);
    stage.addEventListener('pointercancel', endScrub);
  }

  function loadLyricsForSong(songId, currentTrack) {
    const id = String(songId || '');
    state.lyricSongId = id;
    state.lyricIndex = -1;
    state.lyricDirty = true;
    state.lyricInstant = true;
    state.lyricKey = '';
    _lyricRefs = null;
    _lastStructLine = -1;
    _lastStructPhrase = -1;

    if (!id || !/^\d+$/.test(id)) {
      state.lyrics = null;
      state.lyricStatus = currentTrack ? 'none' : 'idle';
      renderLyrics();
      return;
    }

    const cached = LYRIC_CACHE.get(id);
    if (cached) {
      state.lyrics = cached;
      state.lyricStatus = cached.lines.length ? 'ready' : 'none';
      renderLyrics();
      return;
    }

    const seq = ++lyricRequestSeq;
    state.lyrics = null;
    state.lyricStatus = 'loading';
    renderLyrics();

    fetch(`/api/lyric?song_id=${encodeURIComponent(id)}`)
      .then(r => r.json())
      .then(res => {
        if (seq !== lyricRequestSeq || state.lyricSongId !== id) return;
        const data = parseLyric(res?.lrc || '');
        LYRIC_CACHE.set(id, data);
        state.lyrics = data;
        state.lyricStatus = data.lines.length ? 'ready' : (res?.pureMusic ? 'instrumental' : 'none');
        state.lyricDirty = true;
        state.lyricInstant = true;
        renderLyrics();
      })
      .catch(() => {
        if (seq !== lyricRequestSeq || state.lyricSongId !== id) return;
        state.lyrics = null;
        state.lyricStatus = 'error';
        renderLyrics();
      });
  }

  // ── 单键「词幕」：模式注册表驱动的菜单 / 滚轮 / 键盘切换 ──
  function syncLyricModeUI() {
    const label = LYRIC_MODE_LABELS[state.lyricMode] || '流式';
    const cur = $('#lyric-mode-current');
    if (cur) cur.textContent = label;
    const btn = $('#btn-lyric-mode');
    if (btn) {
      btn.title = `词幕 · 当前：${label}（点击选择样式 / 滚轮切换）`;
      btn.setAttribute('aria-label', `词幕，当前歌词样式 ${label}，点击打开样式菜单`);
    }
    $$('#lyric-mode-menu .lmm-item').forEach(el => {
      const active = el.dataset.mode === state.lyricMode;
      el.classList.toggle('active', active);
      el.setAttribute('aria-selected', String(active));
    });
  }

  function buildLyricModeMenu() {
    const menu = $('#lyric-mode-menu');
    if (!menu) return;
    menu.innerHTML = `<div class="lmm-head">词幕 · LYRIC STYLES</div>` + LYRIC_MODES.map(mode => {
      const meta = LYRIC_MODE_META[mode] || { label: mode, desc: '' };
      return `<button type="button" class="lmm-item" role="option" data-mode="${mode}" aria-selected="false">
        <span class="lmm-dot" aria-hidden="true"></span>
        <span class="lmm-text"><b>${meta.label}</b><small>${meta.desc || ''}</small></span>
        <span class="lmm-check" aria-hidden="true">✓</span>
      </button>`;
    }).join('');
    menu.addEventListener('click', e => {
      const item = e.target.closest('.lmm-item');
      if (!item) return;
      e.stopPropagation();
      setLyricMode(item.dataset.mode);
      setLyricModeMenuOpen(false);
      $('#btn-lyric-mode')?.focus();
    });
    menu.addEventListener('keydown', e => {
      if (e.key === 'Escape') {
        setLyricModeMenuOpen(false);
        $('#btn-lyric-mode')?.focus();
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const items = $$('.lmm-item', menu);
        const i = items.indexOf(document.activeElement);
        const next = (i + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length;
        items[next]?.focus();
      } else if (e.key === 'Enter' || e.key === ' ') {
        const focused = document.activeElement?.closest?.('.lmm-item');
        if (focused) {
          e.preventDefault();
          setLyricMode(focused.dataset.mode);
          setLyricModeMenuOpen(false);
          $('#btn-lyric-mode')?.focus();
        }
      }
    });
  }

  function positionLyricModeMenu() {
    const btn = $('#btn-lyric-mode');
    const menu = $('#lyric-mode-menu');
    if (!btn || !menu || menu.classList.contains('hidden')) return;
    const r = btn.getBoundingClientRect();
    const mw = menu.offsetWidth || 198;
    const mh = menu.offsetHeight || 150;
    let left = r.left;
    let top = r.top - mh - 8;
    if (top < 8) top = r.bottom + 8;
    left = Math.max(8, Math.min(left, window.innerWidth - mw - 8));
    top = Math.max(8, Math.min(top, window.innerHeight - mh - 8));
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
  }

  function setLyricModeMenuOpen(open) {
    _lyricModeMenuOpen = !!open;
    const menu = $('#lyric-mode-menu');
    const btn = $('#btn-lyric-mode');
    if (!menu || !btn) return;
    menu.classList.toggle('hidden', !_lyricModeMenuOpen);
    btn.classList.toggle('open', _lyricModeMenuOpen);
    btn.setAttribute('aria-expanded', String(_lyricModeMenuOpen));
    if (_lyricModeMenuOpen) {
      positionLyricModeMenu();
      const active = menu.querySelector('.lmm-item.active') || menu.querySelector('.lmm-item');
      setTimeout(() => active?.focus(), 0);
    }
  }

  function setLyricMode(mode) {
    if (!LYRIC_MODES.includes(mode) || mode === state.lyricMode) return;
    state.lyricMode = mode;
    try { localStorage.setItem('da_lyric_mode', mode); } catch {}
    state.lyricKey = '';
    state.lyricDirty = true;
    state.lyricInstant = true;
    _lyricRefs = null;
    updateLyricNow(true);
    syncLyricModeUI();
    if (_lyricModeMenuOpen) positionLyricModeMenu();
  }

  function cycleLyricModeBy(dir) {
    const i = LYRIC_MODES.indexOf(state.lyricMode);
    const next = LYRIC_MODES[(i + dir + LYRIC_MODES.length) % LYRIC_MODES.length];
    setLyricMode(next);
  }

  // ── Console UP NEXT 队列凹槽（只读展示，点击打开原队列面板） ──
  let queueRefreshTimer = null;
  function scheduleQueueRefresh(delay = 120) {
    clearTimeout(queueRefreshTimer);
    queueRefreshTimer = setTimeout(refreshConsoleQueue, delay);
  }

  async function refreshConsoleQueue() {
    const el = $('#console-queue-list');
    if (!el || state.queueBusy) return;
    state.queueBusy = true;
    try {
      const r = await (await fetch('/api/player/queue')).json();
      const items = [];
      if (r.current) items.push({ ...r.current, _current: true });
      for (const t of (r.queue || [])) items.push(t);
      let html;
      if (!items.length) {
        html = '<div class="q-empty">暂无播放队列</div>';
      } else {
        html = items.slice(0, 3).map((t, i) => {
          const num = String(i + 1).padStart(2, '0');
          const dur = t.duration_ms ? fmtDur(t.duration_ms) : '';
          return `<button type="button" class="q-row${t._current ? ' playing' : ''}" title="${esc(t.artist || '')} — ${esc(t.title || '')}">
            <span class="q-num">${num}</span>
            <span class="q-title"><b>${esc(t.title || '未知')}</b> — ${esc(t.artist || '')}</span>
            <span class="q-dur">${dur || (t._current ? 'NOW' : '')}</span>
          </button>`;
        }).join('');
      }
      if (html !== state.lastQueueHtml) {
        state.lastQueueHtml = html;
        el.innerHTML = html;
      }
    } catch {
      if (state.lastQueueHtml !== '<div class="q-empty">队列加载失败</div>') {
        state.lastQueueHtml = '<div class="q-empty">队列加载失败</div>';
        el.innerHTML = state.lastQueueHtml;
      }
    } finally {
      state.queueBusy = false;
    }
  }

  function refreshConsoleMeta() {
    fetch('/api/user/info').then(r => r.json()).then(info => {
      const el = $('#console-cache-meta');
      if (!el) return;
      if (info && info.loggedIn) {
        const cached = Number(info.cachedCount || 0).toLocaleString();
        el.innerHTML = `本地缓存 <b>${cached}</b> 首 · 已连接网易云`;
      } else {
        el.textContent = '游客模式 · 本地曲库未同步';
      }
    }).catch(() => {});
  }

  // ── 日期 / 时钟辅助（原 #compact-clock 由 renderer.js 每秒更新） ──
  function tickDate() {
    const d = new Date();
    const week = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][d.getDay()];
    const el = $('#head-date');
    if (el) el.textContent = `${d.getMonth() + 1}月${d.getDate()}日 · ${week}`;
  }

  // ── 键盘快捷键 ──
  function bindShortcuts() {
    window.addEventListener('keydown', e => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target;
      const inField = t && t.closest && t.closest('input, textarea, select, [contenteditable="true"]');
      if (inField) return; // 输入框 / 原生设置里正常打字
      if (e.code === 'Escape') {
        $('#queue-panel')?.classList.add('hidden');
        $('#stats-panel')?.classList.add('hidden');
        $('#search-results')?.classList.remove('show');
        return;
      }
      if (e.code === 'KeyM') {
        e.preventDefault();
        toggleMute();
        return;
      }
      if (/^Digit[1-5]$/.test(e.code)) {
        e.preventDefault();
        const st = STATIONS.find(s => s.num === Number(e.code.slice(-1)));
        if (st) setScene(st.key);
        return;
      }
      if (e.code === 'Space') {
        // 焦点在按钮/旋钮上时保留原生 Space 激活行为
        if (t && t.closest && t.closest('button, a, [role="slider"]')) return;
        e.preventDefault();
        $('#btn-play')?.click();
      } else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
        if (t && t.closest && t.closest('[role="slider"]')) return;
        e.preventDefault();
        tuneStep(e.code === 'ArrowLeft' ? -1 : 1);
      }
    });
  }

  // ── 启动 ──
  function init() {
    renderStationControls();
    bindStationControls();
    bindChannelMenu();
    bindNativeControls();
    bindShortcuts();
    initConsoleCollapse();

    // 初始静音状态（不弹 toast）
    setMuted(false, { silent: true });
    $('#btn-mute')?.addEventListener('click', toggleMute);
    // 电台 ⇄ 手记：仅定位跳转，两者始终同时展示
    $('#btn-jump-console')?.addEventListener('click', () => jumpToSection('console'));
    $('#btn-jump-log')?.addEventListener('click', () => jumpToSection('log'));
    $('#btn-jump-log-console')?.addEventListener('click', () => jumpToSection('log'));
    // 单键「词幕」：菜单 / 滚轮 / 键盘切换（模式来自 LYRIC_MODES 注册表，后续新样式自动进入菜单）
    buildLyricModeMenu();
    syncLyricModeUI();
    const lyricModeBtn = $('#btn-lyric-mode');
    lyricModeBtn?.addEventListener('click', e => {
      e.stopPropagation();
      setLyricModeMenuOpen(!_lyricModeMenuOpen);
    });
    lyricModeBtn?.addEventListener('wheel', e => {
      e.preventDefault();
      cycleLyricModeBy(e.deltaY > 0 ? 1 : -1);
    }, { passive: false });
    lyricModeBtn?.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowRight') { e.preventDefault(); e.stopPropagation(); cycleLyricModeBy(1); }
      else if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); cycleLyricModeBy(-1); }
      else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); e.stopPropagation(); setLyricModeMenuOpen(!_lyricModeMenuOpen); }
      else if (e.key === 'Escape') setLyricModeMenuOpen(false);
    });
    document.addEventListener('click', e => {
      if (!_lyricModeMenuOpen) return;
      if (e.target.closest('#lyric-mode-menu') || e.target.closest('#btn-lyric-mode')) return;
      setLyricModeMenuOpen(false);
    });
    window.addEventListener('resize', positionLyricModeMenu);
    window.addEventListener('scroll', () => { if (_lyricModeMenuOpen) setLyricModeMenuOpen(false); }, true);
    bindLyricInteractions();
    renderLyrics();
    syncAllControls();

    // ON AIR / 曲目时长
    syncNowPlayingState(getCurrentStatus());

    const audioPlayer = getAudioPlayer();
    if (audioPlayer) {
      const syncOnState = () => {
        syncNowPlayingState(getCurrentStatus());
        scheduleQueueRefresh();
      };
      ['play', 'pause', 'ended', 'error'].forEach(ev => audioPlayer.addEventListener(ev, syncOnState));
      audioPlayer.addEventListener('timeupdate', () => {
        const len = $('#track-len');
        if (len && Number.isFinite(audioPlayer.duration) && audioPlayer.duration > 0) {
          len.textContent = fmtDur(audioPlayer.duration * 1000);
        }
      });
    }

    // SSE 辅助监听（保留 renderer.js 原逻辑，仅触发台面刷新）
    try {
      if (typeof sse !== 'undefined' && sse && sse.addEventListener) {
        sse.addEventListener('player-state', () => scheduleQueueRefresh());
        sse.addEventListener('sync-done', () => { refreshConsoleMeta(); scheduleQueueRefresh(); });
        sse.addEventListener('nl-say', (e) => {
          try { const d = JSON.parse(e.data); if (!d.final) setThinking(true); } catch {}
        });
        sse.addEventListener('nl-decision', () => setThinking(false));
      }
    } catch {}

    // 队列徽标点击后刷新凹槽，确保和原队列面板同步
    $('#queue-badge')?.addEventListener('click', () => scheduleQueueRefresh(0));
    $('#console-queue-list')?.addEventListener('click', e => {
      if (!e.target.closest('.q-row')) return;
      const panel = $('#queue-panel');
      if (panel && panel.classList.contains('hidden')) $('#queue-badge')?.click();
    });

    // 聊天变化 → 显示屏字幕
    try {
      const chat = $('#chat-messages');
      if (chat) {
        let subTimer = null;
        const obs = new MutationObserver(() => {
          if (subTimer) return;
          subTimer = setTimeout(() => { subTimer = null; updateDjSubFromChat(); }, 90);
        });
        obs.observe(chat, { childList: true, subtree: true, characterData: true });
        updateDjSubFromChat();
      }
    } catch { updateDjSubFromChat(); }

    // 初始拉取队列 / 缓存数 / 日期
    refreshConsoleQueue();
    refreshConsoleMeta();
    tickDate();
    setInterval(tickDate, 60000);
    setInterval(refreshConsoleQueue, 3000);

    // 歌词逐帧驱动（rAF ~30fps 节流）：卡拉OK填色 / 走带 / 换行
    requestAnimationFrame(lyricLoop);
  }

  // 暴露给 renderer.js 的极简钩子（仅读取状态 / 同步展示）
  window.ConsoleUI = {
    isMuted: () => state.muted,
    onNowPlaying: syncNowPlayingState,
    setThinking,
    syncSceneUI,
    refreshConsoleQueue,
    toggleConsoleCollapsed,
    setConsoleCollapsed,
    isConsoleCollapsed: () => state.consoleCollapsed,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
