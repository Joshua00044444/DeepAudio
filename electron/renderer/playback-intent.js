/**
 * 播放意图解析（纯逻辑，可被浏览器与 Node 单测复用）
 * ★ v3.10.3: 从 renderer.js 抽离
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.PlaybackIntent = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  const CN_DIGITS = { 零: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 };
  const NUM_TOKEN = '[0-9零一二两三四五六七八九十]+';

  function parseSpokenNumber(token) {
    if (/^\d+$/.test(token)) return parseInt(token, 10);
    if (!token) return NaN;
    if (token.length === 1) return CN_DIGITS[token] ?? NaN;
    if (token.startsWith('十')) {
      const rest = token.slice(1);
      return 10 + (rest ? (CN_DIGITS[rest] ?? NaN) : 0);
    }
    if (token.includes('十')) {
      const [a, b] = token.split('十');
      const tens = (CN_DIGITS[a] ?? 1) * 10;
      const ones = b ? (CN_DIGITS[b] ?? 0) : 0;
      return tens + ones;
    }
    return CN_DIGITS[token] ?? NaN;
  }

  function normalizeCommandText(text) {
    return String(text || '')
      .trim()
      .replace(/\s+/g, '')
      .replace(/[，。！？!?~～…、]/g, '')
      .replace(/[吧呗呀啊哈嘛]+$/g, '');
  }

  function parsePlaybackIntent(rawText) {
    const compact = normalizeCommandText(rawText);
    if (!compact) return null;

    if (/^(下一首|切歌|换一首|跳过|换歌|下一曲)$/.test(compact)) return { type: 'control', action: 'skip' };
    if (/^(暂停|暂停播放|停止|停止播放|别放了|停一下)$/.test(compact)) return { type: 'control', action: 'pause' };
    if (/^(继续|继续播放|恢复|恢复播放|接着放|接着播放)$/.test(compact)) return { type: 'control', action: 'resume' };

    if (/^(播放常听的|播放我喜欢的|放我喜欢的|播放收藏|放点收藏|随机播放|随便放点)$/.test(compact)) {
      return { type: 'play_liked' };
    }

    if (/^(换一批|换一批歌|换一组|再来一批|重新推荐|来点别的|换点别的|来点新的)$/.test(compact)) {
      const prompt = /别的|新的/.test(compact)
        ? '换一批不同风格的新歌，避免与上一批重复'
        : '换一批新的推荐歌曲，避免与上一批重复';
      return { type: 'new_batch', prompt };
    }

    if (/^(播放类似的|来点类似的|播放相似的|来点相似的)$/.test(compact)) return { type: 'similar' };

    const playVerb = /(播放|放|来|听|播|要)/.test(compact);
    const allTok = /(全部|都|所有|全放|整批|这些)/.test(compact);
    if (allTok && playVerb && compact.length <= 14 && !new RegExp(`第${NUM_TOKEN}(?:首|个)`).test(compact)) {
      return { type: 'play_all' };
    }

    const idxRe = new RegExp(`第(${NUM_TOKEN})(?:首|个)?`, 'g');
    const idxMatches = [...compact.matchAll(idxRe)];
    if (idxMatches.length) {
      const exactOnly = new RegExp(`^第${NUM_TOKEN}(?:首|个)?$`).test(compact);
      if (exactOnly || playVerb) {
        const indices = [];
        for (const m of idxMatches) {
          const n = parseSpokenNumber(m[1]);
          if (Number.isFinite(n) && n > 0 && !indices.includes(n)) indices.push(n);
        }
        if (indices.length) return { type: 'play_indices', indices };
      }
    }

    const m = compact.match(/^(?:play|播放)(.+)$/i);
    if (m && m[1]) return { type: 'search_play', query: m[1] };

    return null;
  }

  function shouldAutoContinue({ enabled = true, loading = false, loggedIn = true } = {}) {
    return !!(enabled && !loading && loggedIn);
  }

  function shouldAutoContinueAfterEnd({ enabled = true, hadNext = false, loggedIn = true } = {}) {
    return !!(enabled && !hadNext && loggedIn);
  }

  return {
    parseSpokenNumber,
    normalizeCommandText,
    parsePlaybackIntent,
    shouldAutoContinue,
    shouldAutoContinueAfterEnd,
  };
});
