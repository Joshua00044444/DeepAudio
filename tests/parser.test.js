/**
 * parser 单测 — 覆盖 v3.7.0 可变推荐数量与 source 字段
 */

import { describe, it, expect } from 'vitest';
import { parseDecision } from '../layer3-context/parser.js';

function makePlay(n) {
  return Array.from({ length: n }, (_, i) => ({
    song_id: 1000 + i,
    title: `Song ${i}`,
    artist: `Artist ${i}`,
    reason: 'reason',
    intro: 'intro',
    source: i % 2 === 0 ? '每日推荐' : '画像',
  }));
}

describe('parseDecision 可变数量', () => {
  it('count=6 时保留 6 首并兼容数字 song_id / source 字段', () => {
    const raw = JSON.stringify({ say: 'hi', play: makePlay(6), reason: 'r' });
    const d = parseDecision(raw, 'trace-1', 6);
    expect(d.play).toHaveLength(6);
    expect(d.play[0].song_id).toBe('1000');
    expect(d.play[0].source).toBe('每日推荐');
    expect(d.play[1].source).toBe('画像');
  });

  it('count=3 且 LLM 只返回 1 首时补齐到 3 首', () => {
    const raw = JSON.stringify({ say: 'hi', play: makePlay(1), reason: 'r' });
    const d = parseDecision(raw, 'trace-2', 3);
    expect(d.play).toHaveLength(3);
  });

  it('count=9 时允许返回 3~9 首，不强行凑满占位歌', () => {
    const raw = JSON.stringify({ say: 'hi', play: makePlay(5), reason: 'r' });
    const d = parseDecision(raw, 'trace-3', 9);
    expect(d.play).toHaveLength(5);
  });

  it('JSON 无法解析时返回兜底并至少 3 首（count>=3）', () => {
    const d = parseDecision('{not json', 'trace-4', 6);
    expect(d.play.length).toBeGreaterThanOrEqual(3);
    expect(d.trace_id).toBe('trace-4');
  });
});

describe('parseDecision playNow 歌名点播（v3.11.3）', () => {
  it('LLM 返回 playNow 时透传（数字 song_id 归一化为字符串）', () => {
    const raw = JSON.stringify({
      say: '《葡萄成熟时》讲的是等待与成熟的比喻……',
      play: makePlay(3),
      reason: 'r',
      playNow: { song_id: 123456, title: '葡萄成熟时', artist: '陈奕迅' },
    });
    const d = parseDecision(raw, 't-pn1', 3);
    expect(d.playNow).toMatchObject({ song_id: '123456', title: '葡萄成熟时', artist: '陈奕迅' });
  });

  it('playNow 缺省时为 null，不影响其余决策', () => {
    const raw = JSON.stringify({ say: 'hi', play: makePlay(3), reason: 'r' });
    const d = parseDecision(raw, 't-pn2', 3);
    expect(d.playNow).toBeNull();
  });

  it('Zod 校验失败的容错分支同样提取 playNow', () => {
    // play 不是数组 → Zod 失败 → 从原始 JSON 兜底提取
    const raw = JSON.stringify({
      say: 'hi',
      play: 'oops',
      reason: 'r',
      playNow: { id: 99, name: '恋爱ing' }, // 字段名变体
    });
    const d = parseDecision(raw, 't-pn3', 3);
    expect(d.playNow).toMatchObject({ song_id: '99', title: '恋爱ing' });
  });

  it('整包解析完全失败时 playNow 为 null', () => {
    const d = parseDecision('{bad', 't-pn4', 3);
    expect(d.playNow).toBeNull();
  });
});

describe('parseDecision 截断修复（v3.11.3 安全网）', () => {
  it('JSON 被 max_tokens 截断：抢救 say + 已闭合的 play 对象', () => {
    // 模拟长讲解 + play 数组生成到第 2 首中途被截断
    const head = '{"say":"《葡萄成熟时》讲的是等待与成熟：你以为在等一个人，其实是在等自己成熟。","play":[' +
      '{"song_id":"28197202","title":"葡萄成熟时","artist":"陈奕迅","reason":"点题之作","intro":"把葡萄的酿制比作感情的沉淀。","source":"探索"},' +
      '{"song_id":"2","title":"花千树","artist":"容祖儿","reason":"同路等待","intro":"把等待慢撮成陪伴，我难过的是等不到之后的体面收场。","sou';
    const d = parseDecision(head, 't-fix1', 3);
    expect(d.say).toContain('等自己成熟');
    expect(d.play.length).toBeGreaterThanOrEqual(1);
    expect(d.play[0]).toMatchObject({ song_id: '28197202', title: '葡萄成熟时' });
    expect(d.reason).toContain('截断');
  });

  it('截断发生在 playNow 内：仍能点出点播歌曲', () => {
    const raw = '{"say":"讲讲等待。","play":[],"playNow":{"song_id":"28197202","title":"葡萄成熟时","art';
    const d = parseDecision(raw, 't-fix2', 3);
    expect(d.playNow).toMatchObject({ song_id: '28197202', title: '葡萄成熟时' });
    expect(d.say).toBe('讲讲等待。');
  });

  it('完全无可抢救内容时仍走纯兜底', () => {
    const d = parseDecision('{"say":"讲讲等', 't-fix3', 3);
    // say 未闭合也能抢救出文本 → 不再是纯兜底；仅当连 say 都没有时才是
    expect(d.say.length).toBeGreaterThan(0);
  });
});
