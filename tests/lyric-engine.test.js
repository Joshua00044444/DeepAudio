import { describe, it, expect } from 'vitest';
import { parseLyric, getLyricState, splitPhrases, LYRIC_CREDIT_RE } from '../electron/renderer/lyric-engine.js';

const SAMPLE = `[ti:测试歌曲]
[ar:测试歌手]
[00:00.00]作词 : 某人
[00:02.00]第一句，第二句。
[00:06.00]第三句！
[00:08.00]第四句`;

describe('lyric-engine（纯解析 / 时序状态机）', () => {
  it('空输入返回空结构', () => {
    expect(parseLyric('')).toEqual({ lines: [], phrases: [], singingTotal: 0 });
    expect(parseLyric(null)).toEqual({ lines: [], phrases: [], singingTotal: 0 });
    expect(getLyricState({ lines: [], phrases: [], singingTotal: 0 }, 1)).toBeNull();
    expect(getLyricState(null, 1)).toBeNull();
  });

  it('解析时间戳、元数据忽略、多时间戳与重复行去重', () => {
    const raw = `[ti:标题]
[00:01.00][00:03.50]重复句
[01:02.345]结尾句
[01:02.345]结尾句`;
    const data = parseLyric(raw);
    expect(data.lines.map(l => [l.t, l.text])).toEqual([
      [1, '重复句'],
      [3.5, '重复句'],
      [62.345, '结尾句'],
    ]);
    // 元数据行/空内容不进入歌词行
    expect(data.lines.some(l => l.text.includes('ti:'))).toBe(false);
  });

  it('credit 行不计数，普通行按顺序编号 singingIndex', () => {
    const data = parseLyric(SAMPLE);
    expect(data.lines).toHaveLength(4);
    expect(data.lines[0].credit).toBe(true);
    expect(data.lines[0].singingIndex).toBe(-1);
    expect(data.lines[1].credit).toBe(false);
    expect(data.singingTotal).toBe(3);
    expect(data.lines.slice(1).map(l => l.singingIndex)).toEqual([0, 1, 2]);
    expect(LYRIC_CREDIT_RE.test('制作人 : 马毓芬')).toBe(true);
    expect(LYRIC_CREDIT_RE.test('作词 : 某人')).toBe(true);
    expect(LYRIC_CREDIT_RE.test('第一句')).toBe(false);
  });

  it('普通句间间隔用完整时长；超长空档按估算时长提前收束进间奏', () => {
    const normal = parseLyric(SAMPLE);
    // 第一句 2s→6s，中间 4s
    expect(normal.lines[1].start).toBe(2);
    expect(normal.lines[1].end).toBe(6);
    // 最后一句无下一行：est = max(2, min(8, 3*0.32+0.8=1.76)) = 2
    expect(normal.lines[3].start).toBe(8);
    expect(normal.lines[3].end).toBe(10);

    const longGap = parseLyric('[00:02.00]短句\n[00:22.00]下一句');
    // 20s 空档 > 12s：按 est = max(2, 2*0.32+0.8=1.44)=2 收束，而不是撑到 22s
    expect(longGap.lines[0].end).toBeCloseTo(4, 5);
    const st = getLyricState(longGap, 7);
    expect(st.phase).toBe('interlude');
    expect(st.index).toBe(0);
  });

  it('短语按标点切分并按字符比例分配时间', () => {
    expect(splitPhrases('第一句，第二句。')).toEqual(['第一句，', '第二句。']);
    expect(splitPhrases('没有标点')).toEqual(['没有标点']);
    const data = parseLyric('[00:02.00]第一句，第二句。\n[00:06.00]下一句');
    const line = data.lines[0];
    expect(line.phrases.map(p => p.text)).toEqual(['第一句，', '第二句。']);
    expect(line.phrases[0].t).toBe(2);
    expect(line.phrases[0].end).toBe(4);
    expect(line.phrases[1].t).toBe(4);
    expect(line.phrases[1].end).toBe(6);
    expect(data.phrases).toHaveLength(3);
  });

  it('getLyricState 输出 singing / credit 相位与行/短语进度', () => {
    const data = parseLyric(SAMPLE);
    const credit = getLyricState(data, 0.5);
    expect(credit.phase).toBe('credit');
    expect(credit.singingIndex).toBe(-1);
    expect(credit.progress).toBe(0);

    const singing = getLyricState(data, 3);
    expect(singing.phase).toBe('singing');
    expect(singing.line.text).toBe('第一句，第二句。');
    expect(singing.progress).toBeCloseTo(0.25, 5);
    expect(singing.singingIndex).toBe(0);
    expect(singing.singingTotal).toBe(3);
    expect(singing.prevLine.text).toBe('作词 : 某人');
    expect(singing.nextLine.text).toBe('第三句！');
    // phrases 含前面 credit 行的 1 条短语，所以当前短语索引为 1（第一句）
    expect(singing.phraseIndex).toBe(1);
    expect(singing.phrase.text).toBe('第一句，');
    expect(singing.phraseProgress).toBeCloseTo(0.5, 5);

    const secondPhrase = getLyricState(data, 4.5);
    expect(secondPhrase.phraseIndex).toBe(2);
    expect(secondPhrase.phrase.text).toBe('第二句。');
    expect(secondPhrase.phraseProgress).toBeCloseTo(0.25, 5);

    const last = getLyricState(data, 9.8);
    expect(last.line.text).toBe('第四句');
    expect(last.progress).toBeCloseTo(0.9, 5);
    expect(last.nextLine).toBeNull();
  });

  it('每一行的 phrases 与其 lineIndex 一致，且全局 phrases 按时间排序', () => {
    const data = parseLyric(SAMPLE);
    for (const line of data.lines) {
      for (const p of line.phrases) expect(data.lines[p.lineIndex]).toBe(line);
    }
    for (let i = 1; i < data.phrases.length; i++) {
      expect(data.phrases[i].t).toBeGreaterThanOrEqual(data.phrases[i - 1].t);
    }
    // credit 行的短语也标记 credit
    expect(data.lines[0].phrases.every(p => p.credit)).toBe(true);
  });
});
