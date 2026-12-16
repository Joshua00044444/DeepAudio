/**
 * genre-map 单元测试 — 覆盖 v3.6.0 修复的 P0-1 / P0-2
 *
 * 验证：
 *   1) 静态映射命中（confidence=1.0）
 *   2) 大小写不敏感匹配
 *   3) 未命中静态表时走 NetEase API 兜底（getCookie 无 TDZ、artist_detail 可调用）
 *   4) 无 cookie / 空艺人降级为 ['其他']
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../layer1-external/ncm/account.js', () => ({
  getCookie: vi.fn(async () => 'MUSIC_U=mock-cookie'),
}));

vi.mock('../layer1-external/ncm/loader.js', () => ({
  search: vi.fn(async ({ keywords }) => ({
    body: { result: { artists: [{ id: 999, name: keywords, briefDesc: '' }] } },
  })),
  artist_detail: vi.fn(async () => ({
    body: { data: { artist: { briefDesc: '一支摇滚乐队，融合流行与民谣元素' } } },
  })),
}));

import { getArtistGenres } from '../layer1-external/distiller/genre-map.js';
import { getCookie } from '../layer1-external/ncm/account.js';
import { search, artist_detail } from '../layer1-external/ncm/loader.js';

beforeEach(() => {
  vi.clearAllMocks();
  getCookie.mockResolvedValue('MUSIC_U=mock-cookie');
});

describe('genre-map 静态映射', () => {
  it('命中静态表时返回 confidence=1.0 且不调用 API', async () => {
    const res = await getArtistGenres('周杰伦');
    expect(res.confidence).toBe(1.0);
    expect(res.genres).toContain('流行');
    expect(search).not.toHaveBeenCalled();
  });

  it('静态表大小写不敏感匹配', async () => {
    const res = await getArtistGenres('radwimps');
    expect(res.confidence).toBe(1.0);
    expect(res.genres.length).toBeGreaterThan(0);
    expect(search).not.toHaveBeenCalled();
  });

  it('空艺人返回 ["其他"]', async () => {
    const res = await getArtistGenres('   ');
    expect(res).toEqual({ genres: ['其他'], confidence: 0 });
  });
});

describe('genre-map API 兜底（P0-1 / P0-2）', () => {
  it('未命中静态表时通过 artist_detail 提取流派，不抛 TDZ / 未导出错误', async () => {
    const res = await getArtistGenres('Midnight Echo');
    expect(getCookie).toHaveBeenCalled();
    expect(search).toHaveBeenCalled();
    expect(artist_detail).toHaveBeenCalledWith({ id: 999, cookie: 'MUSIC_U=mock-cookie' });
    expect(res.confidence).toBe(0.7);
    expect(res.genres).toEqual(expect.arrayContaining(['摇滚', '流行', '民谣']));
  });

  it('无 cookie 时跳过 API 调用并降级', async () => {
    getCookie.mockResolvedValueOnce('');
    const res = await getArtistGenres('Midnight Echo NoCookie');
    expect(search).not.toHaveBeenCalled();
    expect(res).toEqual({ genres: ['其他'], confidence: 0 });
  });

  it('搜索结果艺人名不匹配时返回 confidence=0.3', async () => {
    search.mockResolvedValueOnce({
      body: { result: { artists: [{ id: 1, name: 'Someone Else', briefDesc: '' }] } },
    });
    const res = await getArtistGenres('Another Unknown Artist');
    expect(res.confidence).toBe(0.3);
    expect(res.genres).toEqual(['其他']);
  });
});
