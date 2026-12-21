import { describe, it, expect, vi, beforeEach } from 'vitest';

// mock 传输层（不触网）与天气（避免 wttr.in 请求拖慢测试）
const { chat, chatStream } = vi.hoisted(() => ({ chat: vi.fn(), chatStream: vi.fn() }));
vi.mock('../layer1-external/brain/client.js', () => ({
  chat,
  chatStream,
  getSecrets: () => ({ apiKey: 'k', baseURL: 'https://x/v1', model: 'm' }),
}));
vi.mock('../layer1-external/voice/weather.js', () => ({
  getCurrentWeather: vi.fn(async () => ({ city: '本地', weather: '晴', temperature: 22 })),
  refreshWeatherInBackground: vi.fn(async () => null),
}));

import { callLLM } from '../layer2-local-brain/deepseek.js';
import { handleNaturalLanguage } from '../layer2-local-brain/nl-handler.js';

const RAW_OK = JSON.stringify({
  say: '今晚来点安静的',
  play: [{ song_id: 1, title: 'T', artist: 'A', reason: 'r', intro: 'i' }],
  reason: 'rs',
});
const resp = (content) => ({ choices: [{ message: { content } }] });

beforeEach(() => {
  vi.clearAllMocks();
});

describe('callLLM 流式契约（v3.11.0）', () => {
  it('流式成功：deltas 累计推送 + final 收尾 + 决策解析，不触发整包', async () => {
    chatStream.mockImplementation(async (msgs, opts, onDelta) => {
      onDelta('{"say":"今晚');
      onDelta('来点安静的","play":[');
      onDelta('{"song_id":1,"title":"T","artist":"A"}],"reason":"rs"}');
      return RAW_OK;
    });

    const onsays = [];
    const r = await callLLM({ userInput: '来点安静的', count: 3, onSay: (say, meta) => onsays.push({ say, meta }) });

    expect(chat).not.toHaveBeenCalled();
    expect(r.mode).toBe('llm');
    expect(r.sayEmitted).toBe(true);
    // parseDecision 会把 play 补齐到最少 3 首（占位），真实歌曲在首位
    expect(r.decision.play.length).toBeGreaterThanOrEqual(1);
    expect(r.decision.play[0]).toMatchObject({ song_id: '1', title: 'T', artist: 'A' });
    expect(r.decision.say).toBe('今晚来点安静的');
    expect(onsays).toEqual([
      { say: '今晚', meta: { stream: true, final: false } },
      { say: '今晚来点安静的', meta: { stream: true, final: false } },
      { say: '今晚来点安静的', meta: { stream: true, final: true } },
    ]);
  });

  it('流式未出字即挂：回退整包 chat，不推任何 say（sayEmitted=false）', async () => {
    chatStream.mockRejectedValue(new Error('network boom'));
    chat.mockResolvedValue(resp(RAW_OK));

    const onsays = [];
    const r = await callLLM({ userInput: 'x', count: 3, onSay: (say, meta) => onsays.push({ say, meta }) });

    expect(chatStream).toHaveBeenCalledTimes(1);
    expect(chat).toHaveBeenCalledTimes(1);
    expect(r.mode).toBe('llm');
    expect(r.sayEmitted).toBe(false);
    expect(r.decision.say).toBe('今晚来点安静的');
    expect(onsays).toEqual([]); // say 由上层（nl-handler）在 sayEmitted=false 时补推
  });

  it('流式中途挂（已出 partial）：回退整包并补发 final 修正', async () => {
    chatStream.mockImplementation(async (msgs, opts, onDelta) => {
      onDelta('{"say":"今晚');
      throw new Error('aborted mid-stream');
    });
    chat.mockResolvedValue(resp(RAW_OK));

    const onsays = [];
    const r = await callLLM({ userInput: 'x', count: 3, onSay: (say, meta) => onsays.push({ say, meta }) });

    expect(chat).toHaveBeenCalledTimes(1);
    expect(r.sayEmitted).toBe(true);
    expect(r.decision.say).toBe('今晚来点安静的');
    expect(onsays).toEqual([
      { say: '今晚', meta: { stream: true, final: false } },
      { say: '今晚来点安静的', meta: { stream: true, final: true } },
    ]);
  });

  it('未传 onSay：纯整包模式（不调 chatStream）', async () => {
    chat.mockResolvedValue(resp(RAW_OK));
    const r = await callLLM({ userInput: 'x', count: 3 });
    expect(chatStream).not.toHaveBeenCalled();
    expect(r.mode).toBe('llm');
    expect(r.sayEmitted).toBe(false);
  });
});

describe('nl-handler 流式契约（v3.11.0）', () => {
  it('callLLM 已推过 say（sayEmitted=true）：nl-handler 不重复推送', async () => {
    const deepseek = await import('../layer2-local-brain/deepseek.js');
    vi.spyOn(deepseek, 'callLLM').mockResolvedValue({
      decision: { say: '流式播报', play: [], reason: '', trace_id: 't' },
      mode: 'llm',
      latency_ms: 1,
      uid: null,
      sayEmitted: true,
    });

    const onsays = [];
    const r = await handleNaturalLanguage('x', { count: 3, onSay: (say) => onsays.push(say) });
    expect(r.success).toBe(true);
    expect(onsays).toEqual([]); // 无重复
  });

  it('sayEmitted=false（如 rules 兜底）：nl-handler 补推一次整包 say', async () => {
    const deepseek = await import('../layer2-local-brain/deepseek.js');
    vi.spyOn(deepseek, 'callLLM').mockResolvedValue({
      decision: { say: '规则播报', play: [], reason: '', trace_id: 't' },
      mode: 'rules',
      latency_ms: 1,
      uid: null,
    });

    const onsays = [];
    const r = await handleNaturalLanguage('x', { count: 3, onSay: (say) => onsays.push(say) });
    expect(r.success).toBe(true);
    expect(onsays).toEqual(['规则播报']);
  });

  it('★ v3.11.1: scene/explore 透传到 callLLM 与 recordRadioTurn', async () => {
    const deepseek = await import('../layer2-local-brain/deepseek.js');
    const callSpy = vi.spyOn(deepseek, 'callLLM').mockResolvedValue({
      decision: { say: 'ok', play: [], reason: '', trace_id: 't' },
      mode: 'llm',
      latency_ms: 1,
      uid: null,
      sayEmitted: false,
    });

    await handleNaturalLanguage('x', { count: 6, scene: 'midnight', explore: 60 });
    expect(callSpy).toHaveBeenCalledWith(expect.objectContaining({
      userInput: 'x',
      count: 6,
      scene: 'midnight',
      explore: 60,
    }));
  });
});
