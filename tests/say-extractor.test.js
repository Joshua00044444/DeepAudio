import { describe, it, expect } from 'vitest';
import { createSayStreamParser } from '../layer3-context/say-extractor.js';

const SAY = '深夜的雨天，来点情绪流淌的音乐\n真的 "很好" 听：😊 与中文\u4f60好';
const RAW = JSON.stringify({
  say: SAY,
  play: [{ song_id: '123', title: 'No Surprises', artist: 'Radiohead' }],
  reason: '根据你的收藏',
});

function feedInChunks(raw, size) {
  const parser = createSayStreamParser();
  const emissions = [];
  for (let i = 0; i < raw.length; i += size) {
    const out = parser.push(raw.slice(i, i + size));
    if (out) emissions.push(out);
  }
  const fin = parser.end();
  return { emissions, fin };
}

function assertWellFormed(emissions) {
  for (const text of emissions) {
    const last = text.charCodeAt(text.length - 1);
    expect(last < 0xD800 || last > 0xDBFF).toBe(true); // 不残留未配对高位代理
  }
  for (let i = 1; i < emissions.length; i++) {
    expect(emissions[i].startsWith(emissions[i - 1])).toBe(true); // 累计且互为前缀
  }
}

describe('say-extractor 增量解码（v3.11.0）', () => {
  it('整包一次推入：解码转义并命中 say', () => {
    const p = createSayStreamParser();
    const out = p.push(RAW);
    expect(out).toBe(SAY);
    expect(p.end()).toBe(SAY);
  });

  it('逐字符切分：结果与整包一致，累计输出互为前缀', () => {
    const { emissions, fin } = feedInChunks(RAW, 1);
    expect(fin).toBe(SAY);
    assertWellFormed(emissions);
    expect(emissions[emissions.length - 1]).toBe(SAY);
  });

  it('任意定长切分（2/3/5/17）结果一致', () => {
    for (const size of [2, 3, 5, 17]) {
      const { fin } = feedInChunks(RAW, size);
      expect(fin).toBe(SAY);
    }
  });

  it('say 键不在首位：前置其他键不影响，say 闭合后即可见', () => {
    const raw = JSON.stringify({ reason: 'rs', style: '雨夜电台', say: '晚风正好', play: [] });
    const p = createSayStreamParser();
    const a = p.push(raw.slice(0, 7)); // 尚未触及 say
    const b = p.push(raw.slice(7));    // say 完整闭合（值字符串收尾）
    expect(a).toBe('');
    expect(b).toBe('晚风正好'); // 无需等待后续 play/reason
    expect(p.end()).toBe('晚风正好');
  });

  it('字符串内部出现 say 不误触发（值字符串/转义引号两种形态）', () => {
    // 值恰为 "say"：误匹配后遇逗号自愈，真实的键仍然命中
    const raw1 = '{"note":"say","say":"真话"}';
    const p1 = createSayStreamParser();
    p1.push(raw1);
    expect(p1.end()).toBe('真话');

    // 值内含 \"say\" 转义引号：闭引号被转义吃掉，不触发
    const raw2 = '{"reason":"a\\"say\\"b","say":"假与真"}';
    const p2 = createSayStreamParser();
    p2.push(raw2);
    expect(p2.end()).toBe('假与真');
  });

  it('嵌套对象内的 "say" 同形值先出现：自愈后命中顶层键', () => {
    const raw = '{"play":[{"title":"say"}],"say":"后到"}';
    const p = createSayStreamParser();
    p.push(raw);
    expect(p.end()).toBe('后到');
  });

  it('emoji 转义代理对：解码正确且无半截输出', () => {
    const raw = '{"say":"\\ud83d\\ude00 ok"}'; // 😀 的 \uXXXX 转义形态
    const { emissions, fin } = feedInChunks(raw, 3);
    expect(fin).toBe('😀 ok');
    assertWellFormed(emissions);
  });

  it('字面 emoji 被 chunk 从代理对中间切开：不输出半截', () => {
    const raw = '{"say":"a😀b"}';
    const { emissions, fin } = feedInChunks(raw, 1);
    expect(fin).toBe('a😀b');
    assertWellFormed(emissions);
  });

  it('无 say 键 / 空输入：输出为空', () => {
    const p1 = createSayStreamParser();
    p1.push('{"play":[]}');
    expect(p1.end()).toBe('');

    const p2 = createSayStreamParser();
    expect(p2.push('')).toBe('');
    expect(p2.end()).toBe('');
  });

  it('say 值为数字（非法形态）：安全放弃', () => {
    const p = createSayStreamParser();
    p.push('{"say":5,"play":[]}');
    expect(p.end()).toBe('');
  });

  it('say 后紧跟的最终文本在流中途已可见（首句低延迟）', () => {
    // 模拟 LLM 先输出 say 再慢慢输出 play：say 完整时无需等待后续
    const p = createSayStreamParser();
    const first = p.push('{"say":"深夜电台开始，');
    expect(first).toBe('深夜电台开始，');
    const second = p.push('第一首很适合现在"}');
    expect(second).toBe('深夜电台开始，第一首很适合现在');
    expect(p.end()).toBe('深夜电台开始，第一首很适合现在');
  });
});
