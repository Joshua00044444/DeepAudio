import { describe, it, expect, vi } from 'vitest';
import { getSimilarTracks } from '../layer1-external/music/similar.js';
import { requestRadioNext, mapTrackDto, DEFAULT_CONTINUE_PROMPT } from '../layer2-local-brain/radio-continue.js';

describe('/api/similar 逻辑（similar.js）', () => {
  it('空 song_id 返回空数组，不调用 fetcher', async () => {
    const fetcher = vi.fn();
    expect(await getSimilarTracks('', { fetcher })).toEqual([]);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('归一化字段并按 limit 截断（clamp 1~10）', async () => {
    const fetcher = vi.fn(async () => [
      { song_id: '1', title: 'T1', artist: 'A1' },
      { id: 2, name: 'T2', artist: 'A2' },
      { song_id: '', title: 'bad' },
    ]);
    const r = await getSimilarTracks('100', { limit: 3, fetcher });
    expect(fetcher).toHaveBeenCalledWith('100');
    expect(r).toEqual([
      { song_id: '1', title: 'T1', artist: 'A1' },
      { song_id: '2', title: 'T2', artist: 'A2' },
    ]);

    const fetcher2 = vi.fn(async () => Array.from({ length: 20 }, (_, i) => ({ song_id: String(i), title: 't', artist: 'a' })));
    expect(await getSimilarTracks('1', { limit: 99, fetcher: fetcher2 })).toHaveLength(10);
    expect(await getSimilarTracks('1', { limit: 0, fetcher: fetcher2 })).toHaveLength(5);
  });

  it('fetcher 异常向上抛出', async () => {
    await expect(getSimilarTracks('1', { fetcher: async () => { throw new Error('boom'); } })).rejects.toThrow('boom');
  });
});

describe('电台自动续播请求（radio-continue.js）', () => {
  it('默认参数：count=3、默认提示词、source=radio，回调收到 DTO', async () => {
    const handle = vi.fn(async (prompt, opts) => {
      opts.onSay('hi');
      opts.onTracks([{ song_id: 's1', title: 'T', artist: 'A', reason: 'r', intro: 'i', source: '收藏', extra: 'x' }], { reason: 'overall' }, 'llm');
      return { success: true, decision: { say: 'hi', reason: 'overall', play: [{ song_id: 's1', title: 'T', artist: 'A', reason: 'r', intro: 'i', source: '收藏' }] }, mode: 'llm', latency_ms: 123 };
    });
    const onSay = vi.fn(); const onTracks = vi.fn();
    const r = await requestRadioNext({ body: {}, handleNaturalLanguage: handle, onSay, onTracks });

    expect(handle).toHaveBeenCalledWith(DEFAULT_CONTINUE_PROMPT, expect.objectContaining({ count: 3, source: 'radio' }));
    // ★ v3.11.0: onSay 透传 (say, meta) 二参；非流式场景 meta 为 undefined
    expect(onSay).toHaveBeenCalledWith('hi', undefined);
    expect(onTracks).toHaveBeenCalledWith([{ song_id: 's1', title: 'T', artist: 'A', reason: 'r', intro: 'i', source: '收藏' }], { reason: 'overall' }, 'llm');
    expect(r.success).toBe(true);
    expect(r.decision.play).toEqual([{ song_id: 's1', title: 'T', artist: 'A', reason: 'r', intro: 'i', source: '收藏' }]);
    expect(r.latency_ms).toBe(123);
  });

  it('自定义 prompt 与 count 限制在 1~10', async () => {
    const handle = vi.fn(async () => ({ success: true, decision: { play: [] }, mode: 'rules' }));
    await requestRadioNext({ body: { count: 99, prompt: '自定义' }, handleNaturalLanguage: handle });
    expect(handle).toHaveBeenCalledWith('自定义', expect.objectContaining({ count: 10 }));
    await requestRadioNext({ body: { count: -1 }, handleNaturalLanguage: handle });
    expect(handle).toHaveBeenLastCalledWith(DEFAULT_CONTINUE_PROMPT, expect.objectContaining({ count: 1 }));
  });

  it('mapTrackDto 补齐缺失字段', () => {
    expect(mapTrackDto({ song_id: 1, title: 'T' })).toEqual({ song_id: 1, title: 'T', artist: '', reason: '', intro: '', source: '' });
    expect(mapTrackDto(null)).toEqual({ song_id: '', title: '', artist: '', reason: '', intro: '', source: '' });
  });
});
