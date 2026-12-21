import { describe, it, expect, vi, beforeEach, beforeAll } from 'vitest';
import initSqlJs from 'sql.js';

const holder = vi.hoisted(() => ({ db: null }));

vi.mock('../layer2-local-brain/state.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getDB: () => holder.db, saveToDisk: vi.fn() };
});

import { DBWrapper } from '../layer2-local-brain/state.js';

import {
  getRadioSession,
  getDailyCandidates,
  getFeedbackExclusions,
  getLikedSample,
  buildRadioContext,
  recordRadioTurn,
} from '../layer2-local-brain/radio-session.js';

const SCHEMA = `
CREATE TABLE ncm_songs (song_id TEXT, title TEXT, artist TEXT, album TEXT, source TEXT, added_at INTEGER, uid TEXT, PRIMARY KEY(song_id, source, uid));
CREATE TABLE local_likes (song_id TEXT, title TEXT, artist TEXT, album TEXT, liked_at INTEGER, uid TEXT, PRIMARY KEY(song_id, uid));
CREATE TABLE feedback_events (id INTEGER PRIMARY KEY AUTOINCREMENT, uid TEXT, song_id TEXT, title TEXT, artist TEXT, action TEXT, reason TEXT, created_at INTEGER);
CREATE TABLE daily_songs (song_id TEXT, title TEXT, artist TEXT, album TEXT, reason TEXT, fetched_at INTEGER, uid TEXT, PRIMARY KEY(song_id, uid));
CREATE TABLE daily_playlists (playlist_id TEXT, name TEXT, cover TEXT, track_count INTEGER, fetched_at INTEGER, uid TEXT, PRIMARY KEY(playlist_id, uid));
CREATE TABLE radio_sessions (uid TEXT PRIMARY KEY, style TEXT, queue_json TEXT, played_json TEXT, last_batch_json TEXT, batch_size INTEGER, scene TEXT, explore INTEGER, updated_at INTEGER);
`;

beforeAll(async () => {
  const SQL = await initSqlJs();
  holder.db = new DBWrapper(new SQL.Database());
  holder.db.exec(SCHEMA);
});

beforeEach(() => {
  holder.db.exec('DELETE FROM ncm_songs; DELETE FROM local_likes; DELETE FROM feedback_events; DELETE FROM daily_songs; DELETE FROM daily_playlists; DELETE FROM radio_sessions;');
  const insertSong = holder.db.prepare('INSERT INTO ncm_songs VALUES (?,?,?,?,?,?,?)');
  [['1','L1','LikedArtist','A'],['2','L2','LikedArtist','A'],['3','L3','LikedArtist','A'],
   ['4','S1','SkippedArtist','B'],['5','S2','SkippedArtist','B'],['6','S3','SkippedArtist','B'],
   ['7','N1','Neutral','C'],['8','N2','Neutral','C']].forEach(([id,t,a,al]) => insertSong.run(id,t,a,al,'liked',Date.now(),'1001'));
  insertSong.run('99','Other','Other','X','liked',Date.now(),'2002');
  holder.db.prepare("INSERT INTO local_likes VALUES ('1','L1','LikedArtist','A',?, '1001')").run(Date.now());
  const fb = holder.db.prepare('INSERT INTO feedback_events (uid,song_id,title,artist,action,reason,created_at) VALUES (?,?,?,?,?,?,?)');
  fb.run('1001','4','S1','SkippedArtist','skip','manual',Date.now());
  fb.run('1001','5','S2','SkippedArtist','dislike','manual',Date.now());
  fb.run('1001','6','S3','SkippedArtist','skip','track_end',Date.now());
  holder.db.prepare("INSERT INTO daily_songs VALUES ('D1','Daily1','ArtistD','Al','',?, '1001')").run(Date.now());
  holder.db.prepare("INSERT INTO daily_playlists VALUES ('P1','DailyList','',12,?, '1001')").run(Date.now());
});

describe('radio-session', () => {
  it('空/未知 uid 返回安全默认值', () => {
    expect(getRadioSession('')).toMatchObject({ style: '', played: [], lastBatch: [], queue: [] });
    expect(getLikedSample('', { limit: 5 })).toEqual([]);
    expect(buildRadioContext('')).toBeNull();
  });

  it('反馈排除：一次 skip 降权、连续 >=2 次且未喜欢过的艺人被排除，track_end 不计入', () => {
    const exclusions = getFeedbackExclusions('1001');
    expect(exclusions.length).toBe(2);
    expect(exclusions.map(e => e.song_id).sort()).toEqual(['4', '5']);
    expect(exclusions.every(e => e.reason === undefined)).toBe(true);

    const sample = getLikedSample('1001', { limit: 10 });
    const artists = sample.map(s => s.artist);
    // SkippedArtist 有 2 次 skip/dislike（track_end 不算）且未被喜欢 → 排除
    expect(artists).not.toContain('SkippedArtist');
    // 其他 uid 的歌曲不出现
    expect(sample.some(s => s.song_id === '99')).toBe(false);
    // LikedArtist 优先排在最前
    expect(artists.slice(0, 3)).toEqual(['LikedArtist', 'LikedArtist', 'LikedArtist']);
    expect(artists).toContain('Neutral');
  });

  it('候选池支持排除已推荐 song_id 与 limit', () => {
    const sample = getLikedSample('1001', { limit: 2, excludeIds: ['1', '2', '3'] });
    expect(sample.length).toBe(2);
    expect(sample.every(s => !['1', '2', '3', '4', '5', '6'].includes(s.song_id))).toBe(true);
  });

  it('buildRadioContext 聚合会话/候选/每日推荐/排除列表', () => {
    const ctx = buildRadioContext('1001', { batchSize: 6 });
    expect(ctx.session.batchSize).toBe(6);
    expect(ctx.likedSample.length).toBeLessThanOrEqual(20);
    expect(ctx.daily.songs[0]).toMatchObject({ song_id: 'D1' });
    expect(ctx.daily.playlists[0].name).toBe('DailyList');
    expect(ctx.exclusions.length).toBe(2);
  });

  it('recordRadioTurn 持久化电台风格/已推荐历史/最近批次，并去重 played', () => {
    recordRadioTurn('1001', {
      decision: { style: '深夜舒缓' },
      tracks: [{ song_id: '7', title: 'N1', artist: 'Neutral', source: '收藏' }, { song_id: 'D1', title: 'Daily1', artist: 'ArtistD', source: '每日推荐' }],
    });
    let session = getRadioSession('1001');
    expect(session.style).toBe('深夜舒缓');
    expect(session.played).toEqual(['7', 'D1']);
    expect(session.lastBatch.length).toBe(2);
    expect(session.batchSize).toBe(2);

    recordRadioTurn('1001', { tracks: [{ song_id: '7', title: 'N1', artist: 'Neutral' }] });
    session = getRadioSession('1001');
    expect(session.played).toEqual(['D1', '7']);
  });

  it('★ v3.11.1: recordRadioTurn 持久化 scene/explore，未传时保留会话已有值', () => {
    recordRadioTurn('1001', { tracks: [], scene: 'midnight', explore: 60 });
    let session = getRadioSession('1001');
    expect(session.scene).toBe('midnight');
    expect(session.explore).toBe(60);

    // 未传 → 保留上次；非法 scene/explore 归一化回退
    recordRadioTurn('1001', { tracks: [] });
    session = getRadioSession('1001');
    expect(session.scene).toBe('midnight');
    expect(session.explore).toBe(60);

    recordRadioTurn('1001', { tracks: [], scene: 'hack', explore: 999 });
    session = getRadioSession('1001');
    expect(session.scene).toBe('default');
    expect(session.explore).toBe(100);
  });

  it('★ v3.11.1: buildRadioContext 探索度调整候选池构成（liked 抽样配额）', () => {
    // 现有 liked 数据仅 8 首，直接反映在返回数量上不足以区分 24/20 — 用配额函数语义验证：
    // explore=0 的 liked 配额上限更高；explore=100 更低。造 30 首歌让差异可见。
    const ins = holder.db.prepare("INSERT INTO ncm_songs VALUES (?,?,?,?,?,?,?)");
    for (let i = 100; i < 130; i++) ins.run(String(i), `E${i}`, 'Pool', 'Al', 'liked', Date.now(), '1001');

    const conservative = buildRadioContext('1001', { explore: 0 });
    const bold = buildRadioContext('1001', { explore: 100 });
    expect(conservative.likedSample.length).toBeGreaterThan(bold.likedSample.length);
    // context 携带归一化后的 scene/explore 供 prompt 注入
    expect(conservative.explore).toBe(0);
    expect(bold.explore).toBe(100);
    expect(conservative.session.explore).toBe(0);
    // 越界参数安全回退
    expect(buildRadioContext('1001', { explore: 1234, scene: 'nope' }).explore).toBe(100);
    expect(buildRadioContext('1001', { explore: 1234, scene: 'nope' }).session.scene).toBe('default');
  });
});
