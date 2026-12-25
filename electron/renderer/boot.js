/**
 * DeepAudio Boot Screen — v3.13.0 应用启动「电台开机」序列
 *
 * 覆盖在页面最上层；启动时先播放：
 *   BLACK START（黑屏 → 琥珀扫描线展开）→ 显示窗点亮 → SIGNAL SCAN（88→108）→ LOCKING（回落 88.0）→ ON AIR
 * 等主流程（renderer.js）确认登录态后调用 BootScreen.reveal('app'|'login')，
 * 达到最短开机时长后由本脚本负责显示目标界面并退场。
 */
(() => {
  'use strict';
  const overlay = document.querySelector('#boot-overlay');
  if (!overlay) return;

  const reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  const seqMs = reduced ? 180 : 1520;
  const exitMs = reduced ? 80 : 560;
  const start = performance.now();

  const phaseEl = document.querySelector('#boot-phase');
  const detailEl = document.querySelector('#boot-detail');
  const freqEl = document.querySelector('#boot-freq');
  const freqTopEl = document.querySelector('#boot-freq-top');
  const stationEl = document.querySelector('#boot-station');
  const bottomStateEl = document.querySelector('#boot-bottom-state');
  const progressEl = document.querySelector('#boot-progress-bar');

  let revealed = false;
  let pending = null;
  let revealTimer = null;

  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const easeInOut = (t) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2);
  const setFreq = (freq) => {
    const text = freq.toFixed(1);
    if (freqEl) freqEl.textContent = text;
    if (freqTopEl) freqTopEl.textContent = text;
  };
  const setP = (p) => {
    const v = Math.max(0, Math.min(1, p));
    overlay.style.setProperty('--boot-p', v.toFixed(4));
  };
  const setProgress = (p) => {
    const v = Math.max(0, Math.min(1, p));
    if (progressEl) progressEl.style.transform = `scaleX(${v.toFixed(4)})`;
  };
  const setLine = (widthPct, opacity) => {
    overlay.style.setProperty('--boot-line', Math.max(0, Math.min(100, widthPct)).toFixed(2) + '%');
    overlay.style.setProperty('--boot-line-op', Math.max(0, Math.min(1, opacity)).toFixed(3));
  };

  let lastOnAir = null;
  let lastAwake = null;
  function frame(now) {
    const t = Math.min(1, (now - start) / seqMs);
    let phase = 'POWER ON';
    let detail = 'WARMING UP';
    let station = 'STANDBY';
    let p = 0;
    let freq = 88.0;
    let onair = false;
    let awake = false;
    let line = 0;
    let lineOp = 0;

    if (t < 0.13) {
      // 黑屏：一条琥珀扫描线从中心向两侧展开
      const k = t / 0.13;
      phase = 'POWER ON'; detail = 'WARMING UP'; station = 'STANDBY';
      line = k * 100; lineOp = 1;
    } else if (t < 0.30) {
      // 显示窗点亮；陶瓷机壳被屏幕光慢慢打亮
      const k = (t - 0.13) / 0.17;
      phase = 'POWER ON'; detail = 'DISPLAY ONLINE'; station = 'STANDBY';
      awake = true; line = 100; lineOp = 1 - easeOutCubic(k);
    } else if (t < 0.66) {
      const k = (t - 0.30) / 0.36;
      const e = easeOutCubic(k);
      phase = 'SIGNAL SCAN'; detail = 'SCANNING 88–108 MHz'; station = 'SCANNING';
      p = e; freq = 88 + e * 20; awake = true;
    } else if (t < 0.79) {
      const k = (t - 0.66) / 0.13;
      const e = easeInOut(k);
      phase = 'LOCKING'; detail = 'LOCKING CHANNEL'; station = 'LOCKING';
      p = 1 - e; freq = 108 - e * 20; awake = true;
    } else {
      phase = 'ON AIR'; detail = 'READY · TUNED 88.0 MHz'; station = 'FREE STATION';
      p = 0; freq = 88.0; awake = true; onair = true;
    }

    if (phaseEl) phaseEl.textContent = phase;
    if (detailEl) detailEl.textContent = detail;
    if (stationEl) stationEl.textContent = station;
    if (bottomStateEl) bottomStateEl.textContent = onair ? 'ON AIR' : (awake ? 'TUNING' : 'STANDBY');
    setFreq(freq);
    setP(t < 0.30 || t >= 0.79 ? 0 : p);
    setProgress(t);
    setLine(line, lineOp);

    if (awake !== lastAwake) {
      lastAwake = awake;
      overlay.classList.toggle('boot-awake', awake);
    }
    if (onair !== lastOnAir) {
      lastOnAir = onair;
      overlay.classList.toggle('boot-onair', onair);
    }
    if (t < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  function applyReveal() {
    if (revealed || !pending) return;
    revealed = true;
    const { target, cb } = pending;
    const login = document.querySelector('#login-overlay');
    const app = document.querySelector('#app');

    if (target === 'app') {
      login?.classList.add('hidden');
      app?.classList.remove('hidden');
      app?.classList.remove('app-enter');
      try { void app.offsetWidth; } catch {}
      app?.classList.add('app-enter');
    } else {
      app?.classList.add('hidden');
      login?.classList.remove('hidden');
      login?.classList.remove('boot-revealed', 'login-enter');
      try { void login.offsetWidth; } catch {}
      login?.classList.add('boot-revealed');
    }

    overlay.classList.add('boot-exit');
    setTimeout(() => {
      overlay.classList.add('hidden');
      app?.classList.remove('app-enter');
      login?.classList.remove('boot-revealed', 'login-enter');
      try { window.dispatchEvent(new Event('resize')); } catch {}
      if (typeof cb === 'function') { try { cb(); } catch { /* ignore */ } }
    }, exitMs);
  }

  function reveal(target, cb) {
    if (revealed) return;
    pending = { target: target === 'app' ? 'app' : 'login', cb };
    const wait = Math.max(0, seqMs - (performance.now() - start));
    clearTimeout(revealTimer);
    revealTimer = setTimeout(applyReveal, wait);
  }

  window.BootScreen = { reveal };

  // 兜底：主流程异常未调用 reveal 时，超时后自动落到登录页，避免永远停留在开机画面
  setTimeout(() => {
    if (revealed || pending) return;
    const appShown = document.querySelector('#app') && !document.querySelector('#app').classList.contains('hidden');
    reveal(appShown ? 'app' : 'login');
  }, 5000);
})();
