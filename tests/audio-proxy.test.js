import { describe, it, expect } from 'vitest';
import { isAllowedAudioUrl, audioContentTypeForUrl, audioProxyHeadersFor } from '../electron/audio-proxy.js';

describe('音频代理域名白名单（v3.10.5 SSRF 防护）', () => {
  it('放行网易云音频 CDN（*.music.126.net）', () => {
    expect(isAllowedAudioUrl('http://m7.music.126.net/2026/xxx/xxx.mp3')).toBe(true);
    expect(isAllowedAudioUrl('https://m801.music.126.net/2026/xxx/xxx.flac')).toBe(true);
    expect(isAllowedAudioUrl('http://music.126.net/a.mp3')).toBe(true);
  });

  it('拒绝其他域名与协议', () => {
    // 内网 / SSRF 目标
    expect(isAllowedAudioUrl('http://192.168.1.1/admin')).toBe(false);
    expect(isAllowedAudioUrl('http://127.0.0.1:21370/api/status')).toBe(false);
    expect(isAllowedAudioUrl('http://169.254.169.254/latest/meta-data')).toBe(false);
    // 伪装后缀（非自身/子域）
    expect(isAllowedAudioUrl('http://music.126.net.evil.com/a.mp3')).toBe(false);
    expect(isAllowedAudioUrl('http://evilmusic.126.net.cn/a.mp3')).toBe(false);
    // 其他协议 / 垃圾输入
    expect(isAllowedAudioUrl('file:///C:/Windows/system.ini')).toBe(false);
    expect(isAllowedAudioUrl('ftp://m7.music.126.net/a.mp3')).toBe(false);
    expect(isAllowedAudioUrl('')).toBe(false);
    expect(isAllowedAudioUrl('not a url')).toBe(false);
    expect(isAllowedAudioUrl(undefined)).toBe(false);
  });

  it('Content-Type 按扩展名推导，头构造保留 Range/Referer', () => {
    expect(audioContentTypeForUrl('http://m7.music.126.net/a.flac', null)).toBe('audio/flac');
    expect(audioContentTypeForUrl('http://m7.music.126.net/a.mp3', 'application/octet-stream')).toBe('audio/mpeg');
    expect(audioContentTypeForUrl('http://m7.music.126.net/a?x=1', 'audio/mpeg')).toBe('audio/mpeg');

    const headers = audioProxyHeadersFor('http://m7.music.126.net/a.mp3', 'bytes=0-99');
    expect(headers.Range).toBe('bytes=0-99');
    expect(headers.Referer).toBe('https://music.163.com/');
  });
});
