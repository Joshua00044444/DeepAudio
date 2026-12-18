/**
 * 音频代理辅助（★ v3.10.5 从 main.js 抽离，纯逻辑可单测）
 *
 * - 域名白名单：仅允许转发网易云音频 CDN（*.music.126.net），
 *   防止 /api/audio 被当作开放代理用于 SSRF。
 * - 请求头 / Content-Type 推导（来自 Mineradio 迁移）。
 */

const ALLOWED_AUDIO_SUFFIXES = ['music.126.net'];

/**
 * 校验音频直链是否属于白名单域名
 * @param {string} rawUrl
 * @returns {boolean}
 */
export function isAllowedAudioUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return ALLOWED_AUDIO_SUFFIXES.some(sfx => host === sfx || host.endsWith(`.${sfx}`));
  } catch {
    return false;
  }
}

const PROXY_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

/**
 * 构造上游请求头（Referer 伪装 + Range 透传）
 * @param {string} audioUrl
 * @param {string} range
 */
export function audioProxyHeadersFor(audioUrl, range) {
  const headers = {
    'User-Agent': PROXY_UA,
    'Referer': 'https://music.163.com/',
  };
  try {
    const host = new URL(audioUrl).hostname.toLowerCase();
    if (host.includes('qq.com') || host.includes('qpic.cn')) {
      headers.Referer = 'https://y.qq.com/';
    }
  } catch (e) { /* ignore invalid URL */ }
  if (range) headers.Range = range;
  return headers;
}

/**
 * 按扩展名推导音频 Content-Type（上游类型兜底）
 * @param {string} audioUrl
 * @param {string|null} upstreamType
 */
export function audioContentTypeForUrl(audioUrl, upstreamType) {
  let pathname = '';
  try { pathname = new URL(audioUrl).pathname.toLowerCase(); } catch (e) {}
  if (/\.flac$/.test(pathname)) return 'audio/flac';
  if (/\.mp3$/.test(pathname))  return 'audio/mpeg';
  if (/\.(m4a|mp4)$/.test(pathname)) return 'audio/mp4';
  if (/\.ogg$/.test(pathname)) return 'audio/ogg';
  if (/\.wav$/.test(pathname)) return 'audio/wav';
  return upstreamType || 'audio/mpeg';
}
