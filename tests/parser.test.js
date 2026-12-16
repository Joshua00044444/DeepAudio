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
