/**
 * netease 音质降级链单测 — 覆盖 v3.6.1 修复的 P0-3
 *
 * 验证 song_url_v1 抛错时能正确降级到 song_url（loader 已导出、netease 已导入）。
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../layer1-external/ncm/account.js', () => ({
  getCookie: vi.fn(async () => 'MUSIC_U=mock-cookie'),
}));

vi.mock('../layer1-external/ncm/loader.js', () => ({
  cloudsearch: vi.fn(),
  song_url_v1: vi.fn(),
  song_url: vi.fn(),
  song_detail: vi.fn(),
  lyric: vi.fn(),
  simi_song: vi.fn(),
}));

import { getSongUrlEnhanced } from '../layer1-external/music/netease.js';
import { song_url_v1, song_url } from '../layer1-external/ncm/loader.js';

beforeEach(() => {
  vi.clearAllMocks();
});

describe('getSongUrlEnhanced 音质降级链', () => {
  it('song_url_v1 抛错时降级到 song_url 并返回可播放地址', async () => {
    song_url_v1.mockRejectedValueOnce(new Error('v1 unavailable'));
    song_url.mockResolvedValueOnce({
      body: { data: [{ url: 'https://example.com/a.mp3', br: 128000, type: 'mp3', code: 200 }] },
    });

    const res = await getSongUrlEnhanced('12345', 'standard');

    expect(song_url_v1).toHaveBeenCalledTimes(1);
    expect(song_url).toHaveBeenCalledTimes(1);
    expect(res.playable).toBe(true);
    expect(res.url).toBe('https://example.com/a.mp3');
    expect(res.level).toBe('standard');
  });

  it('无效 songId 直接返回 invalid_id，不调用 API', async () => {
    const res = await getSongUrlEnhanced('not-a-number');
    expect(res.playable).toBe(false);
    expect(res.restriction.category).toBe('invalid_id');
    expect(song_url_v1).not.toHaveBeenCalled();
  });
});
