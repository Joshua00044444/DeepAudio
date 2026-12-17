import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

let API;
beforeAll(() => {
  const code = readFileSync(new URL('../electron/renderer/playback-intent.js', import.meta.url), 'utf8');
  const sandbox = { module: { exports: {} } };
  sandbox.exports = sandbox.module.exports;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox);
  API = sandbox.module.exports;
});

describe('语音/文字播放意图解析（playback-intent.js）', () => {
  it('中文/阿拉伯数字解析', () => {
    expect(API.parseSpokenNumber('1')).toBe(1);
    expect(API.parseSpokenNumber('一')).toBe(1);
    expect(API.parseSpokenNumber('十')).toBe(10);
    expect(API.parseSpokenNumber('十二')).toBe(12);
    expect(API.parseSpokenNumber('二十')).toBe(20);
    expect(API.parseSpokenNumber('两')).toBe(2);
    expect(Number.isNaN(API.parseSpokenNumber('x'))).toBe(true);
  });

  it('播放控制指令：下一首/暂停/继续（含语气词和标点）', () => {
    expect(API.parsePlaybackIntent('下一首')).toEqual({ type: 'control', action: 'skip' });
    expect(API.parsePlaybackIntent('换一首吧！')).toEqual({ type: 'control', action: 'skip' });
    expect(API.parsePlaybackIntent('暂停，')).toEqual({ type: 'control', action: 'pause' });
    expect(API.parsePlaybackIntent('继续播放吧')).toEqual({ type: 'control', action: 'resume' });
  });

  it('点播序号：单个/多个/中文数字/无动词短指令', () => {
    expect(API.parsePlaybackIntent('播放第一首')).toEqual({ type: 'play_indices', indices: [1] });
    expect(API.parsePlaybackIntent('播放第2首')).toEqual({ type: 'play_indices', indices: [2] });
    expect(API.parsePlaybackIntent('播放第一首和第三首')).toEqual({ type: 'play_indices', indices: [1, 3] });
    expect(API.parsePlaybackIntent('第二首吧')).toEqual({ type: 'play_indices', indices: [2] });
    expect(API.parsePlaybackIntent('我想听第10首')).toEqual({ type: 'play_indices', indices: [10] });
  });

  it('播放全部/收藏/换一批/相似/点歌搜索', () => {
    expect(API.parsePlaybackIntent('播放全部')).toEqual({ type: 'play_all' });
    expect(API.parsePlaybackIntent('都放一遍吧')).toEqual({ type: 'play_all' });
    expect(API.parsePlaybackIntent('播放常听的')).toEqual({ type: 'play_liked' });
    expect(API.parsePlaybackIntent('随机播放')).toEqual({ type: 'play_liked' });
    expect(API.parsePlaybackIntent('换一批')).toEqual({ type: 'new_batch', prompt: '换一批新的推荐歌曲，避免与上一批重复' });
    expect(API.parsePlaybackIntent('来点别的')).toEqual({ type: 'new_batch', prompt: '换一批不同风格的新歌，避免与上一批重复' });
    expect(API.parsePlaybackIntent('播放类似的')).toEqual({ type: 'similar' });
    expect(API.parsePlaybackIntent('播放周杰伦')).toEqual({ type: 'search_play', query: '周杰伦' });
    expect(API.parsePlaybackIntent('play Coldplay')).toEqual({ type: 'search_play', query: 'Coldplay' });
  });

  it('非指令与提问不误判', () => {
    expect(API.parsePlaybackIntent('来点适合下雨天放松的歌')).toBeNull();
    expect(API.parsePlaybackIntent('第一首是谁唱的')).toBeNull();
    expect(API.parsePlaybackIntent('')).toBeNull();
    expect(API.parsePlaybackIntent('   ')).toBeNull();
  });

  it('自动续播触发条件', () => {
    expect(API.shouldAutoContinue({ enabled: true, loading: false, loggedIn: true })).toBe(true);
    expect(API.shouldAutoContinue({ enabled: false, loading: false, loggedIn: true })).toBe(false);
    expect(API.shouldAutoContinue({ enabled: true, loading: true, loggedIn: true })).toBe(false);
    expect(API.shouldAutoContinue({ enabled: true, loading: false, loggedIn: false })).toBe(false);
    expect(API.shouldAutoContinueAfterEnd({ enabled: true, hadNext: false, loggedIn: true })).toBe(true);
    expect(API.shouldAutoContinueAfterEnd({ enabled: true, hadNext: true, loggedIn: true })).toBe(false);
    expect(API.shouldAutoContinueAfterEnd({ enabled: true, hadNext: false, loggedIn: false })).toBe(false);
  });
});
