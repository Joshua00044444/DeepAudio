import { describe, it, expect } from 'vitest';
import {
  SCENES,
  EXPLORE_LEVELS,
  DEFAULT_EXPLORE,
  normalizeScene,
  normalizeExplore,
  explorePoolLimits,
  exploreInstruction,
} from '../layer3-context/scene-presets.js';

describe('scene-presets（v3.11.1 参数归一化）', () => {
  it('SCENES 覆盖需求中的六个模板，均有 label 与 prompt', () => {
    expect(Object.keys(SCENES).sort()).toEqual(['commute', 'default', 'midnight', 'rainy', 'study', 'workout']);
    for (const key of Object.keys(SCENES)) {
      expect(SCENES[key].label).toBeTruthy();
      // default=自定义（用户自由输入）无注入指令，其余场景必须有 prompt
      if (key !== 'default') expect(SCENES[key].prompt.length).toBeGreaterThan(0);
    }
  });

  it('normalizeScene：非法值回退 default，合法值原样返回', () => {
    expect(normalizeScene('midnight')).toBe('midnight');
    expect(normalizeScene('hack')).toBe('default');
    expect(normalizeScene('')).toBe('default');
    expect(normalizeScene(undefined)).toBe('default');
    expect(normalizeScene(null)).toBe('default');
    expect(normalizeScene(123)).toBe('default');
  });

  it('normalizeExplore：档位原样通过，非法值回退默认 30', () => {
    expect(EXPLORE_LEVELS).toEqual([0, 30, 60, 100]);
    expect(DEFAULT_EXPLORE).toBe(30);
    for (const level of EXPLORE_LEVELS) expect(normalizeExplore(level)).toBe(level);
    expect(normalizeExplore('30')).toBe(30);
    expect(normalizeExplore('abc')).toBe(30);
    expect(normalizeExplore(undefined)).toBe(30);
    expect(normalizeExplore(null)).toBe(30);
    expect(normalizeExplore(NaN)).toBe(30);
  });

  it('normalizeExplore：越界值就近吸附档位', () => {
    expect(normalizeExplore(-50)).toBe(0);
    expect(normalizeExplore(999)).toBe(100);
    expect(normalizeExplore(10)).toBe(0);   // 距 0 更近
    expect(normalizeExplore(50)).toBe(60);  // 距 60 更近
    expect(normalizeExplore(15)).toBe(0);   // 平局取低档
  });

  it('explorePoolLimits：探索度越高，候选池配额越小（候选构成随之变化）', () => {
    const limits = [0, 30, 60, 100].map(explorePoolLimits);
    // liked 配额单调递减
    expect(limits[0].liked).toBeGreaterThan(limits[1].liked);
    expect(limits[1].liked).toBeGreaterThan(limits[2].liked);
    expect(limits[2].liked).toBeGreaterThan(limits[3].liked);
    // 边界值明确（探索度 0 收藏优先 / 100 仅锚点）
    expect(limits[0]).toEqual({ liked: 24, daily: 24 });
    expect(limits[3]).toEqual({ liked: 8, daily: 15 });
    // 输入越界同样归一化
    expect(explorePoolLimits(45)).toEqual(explorePoolLimits(30));
  });

  it('exploreInstruction：四档各有不同指令文案', () => {
    const texts = [0, 30, 60, 100].map(exploreInstruction);
    expect(new Set(texts).size).toBe(4);
    expect(texts.every(t => t.length > 0)).toBe(true);
    expect(exploreInstruction(50)).toBe(exploreInstruction(60));
    expect(exploreInstruction('bad')).toBe(exploreInstruction(30));
  });
});
