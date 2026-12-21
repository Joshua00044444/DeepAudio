import { describe, it, expect, vi, beforeAll, beforeEach } from 'vitest';
import initSqlJs from 'sql.js';

const holder = vi.hoisted(() => ({ db: null }));

vi.mock('../layer2-local-brain/state.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, getDB: () => holder.db, saveToDisk: vi.fn() };
});

import { DBWrapper } from '../layer2-local-brain/state.js';
import { SCHEMA } from '../layer2-local-brain/state.js';
import { getRadioStats } from '../layer2-local-brain/radio-stats.js';

beforeAll(async () => {
  const SQL = await initSqlJs();
  holder.db = new DBWrapper(new SQL.Database());
  holder.db.exec(SCHEMA);
});

beforeEach(() => {
  holder.db.exec(`
    DELETE FROM ncm_songs; DELETE FROM local_likes; DELETE FROM feedback_events;
    DELETE FROM daily_songs; DELETE FROM daily_playlists; DELETE FROM radio_sessions;
  `);
  const ins = holder.db.prepare("INSERT INTO ncm_songs (song_id,title,artist,album,source,added_at,uid) VALUES (?,?,?,?,?,?,?)");
  // uid 1001：3 首 Radiohead / 2 首 张悬 / 1 首 Sigur Rós；uid 2002 的不计入
  [['1', 'No Surprises', 'Radiohead'], ['2', 'Karma Police', 'Radiohead'], ['3', 'Creep', 'Radiohead'],
   ['4', '宝贝', '张悬'], ['5', '喜欢', '张悬'], ['6', 'Hoppípolla', 'Sigur Rós']]
    .forEach(([id, t, a]) => ins.run(id, t, a, 'Al', 'liked', Date.now(), '1001'));
  ins.run('99', 'Other', 'Other', 'X', 'liked', Date.now(), '2002');

  const like = holder.db.prepare('INSERT INTO local_likes (song_id,title,artist,album,liked_at,uid) VALUES (?,?,?,?,?,?)');
  like.run('1', 'No Surprises', 'Radiohead', 'Al', 1000, '1001');
  like.run('4', '宝贝', '张悬', 'Al', 2000, '1001');

  const fb = holder.db.prepare('INSERT INTO feedback_events (uid,song_id,title,artist,action,reason,created_at) VALUES (?,?,?,?,?,?,?)');
  fb.run('1001', '6', 'Hoppípolla', 'Sigur Rós', 'skip', 'manual', Date.now());
  fb.run('1001', '5', '喜欢', '张悬', 'skip', 'track_end', Date.now());     // 不计入
  fb.run('1001', '2', 'Karma Police', 'Radiohead', 'skip', 'mood_adjust', Date.now()); // 不计入
  fb.run('1001', '4', '宝贝', '张悬', 'dislike', 'manual', Date.now());
  fb.run('1001', '1', 'No Surprises', 'Radiohead', 'like', 'toggle_like', Date.now());

  holder.db.prepare(
    "INSERT INTO radio_sessions (uid,style,queue_json,played_json,last_batch_json,batch_size,scene,explore,updated_at) VALUES (?,?,?,?,?,?,?,?,?)"
  ).run('1001', '雨夜电台', '[]', JSON.stringify(['1', '2', '3', '1']), JSON.stringify([
    { song_id: '6', title: 'Hoppípolla', artist: 'Sigur Rós', source: '收藏' },
  ]), 1, 'rainy', 60, Date.now());

  const now = Date.now();
  holder.db.prepare(
    "INSERT INTO daily_songs (song_id,title,artist,album,reason,fetched_at,uid) VALUES (?,?,?,?,?,?,?)"
  ).run('D1', 'Daily1', 'A', '', '', now, '1001');
  holder.db.prepare(
    "INSERT INTO daily_playlists (playlist_id,name,cover,track_count,fetched_at,uid) VALUES (?,?,?,?,?,?)"
  ).run('P1', '每日歌单', '', 10, now, '1001');
});

describe('radio-stats 口径一致（v3.11.2 即时 SQL 统计）', () => {
  it('空 uid 返回 null', () => {
    expect(getRadioStats(holder.db, '')).toBeNull();
    expect(getRadioStats(holder.db, null)).toBeNull();
  });

  it('计数与 DB 直查口径一致（跨用户数据不计入）', () => {
    const s = getRadioStats(holder.db, '1001');
    // 曲库：1001 有 6 首（2002 的不计入）
    expect(s.cachedSongs).toBe(6);
    expect(s.cachedSongs).toBe(holder.db.prepare("SELECT COUNT(*) cnt FROM ncm_songs WHERE source='liked' AND uid='1001'").get().cnt);
    // 喜爱：2
    expect(s.likes.total).toBe(2);
    expect(s.likes.recent[0].song_id).toBe('4'); // liked_at 2000 最新
    // 推荐历史：played_json ['1','2','3','1'] 去重后 3
    expect(s.recommended.playedCount).toBe(3);
    expect(s.recommended.lastBatch).toHaveLength(1);
    expect(s.recommended.style).toBe('雨夜电台');
    expect(s.recommended.scene).toBe('rainy');
    expect(s.recommended.sceneLabel).toBe('雨天');
    expect(s.recommended.explore).toBe(60);
    // 反馈：skip 仅 manual 1 次（track_end/mood_adjust 不计入）
    expect(s.feedback).toEqual({ skip: 1, dislike: 1, like: 1, total: 3 });
    // 每日推荐：1 歌 1 单，刚抓取 → 新鲜
    expect(s.daily.songs).toBe(1);
    expect(s.daily.playlists).toBe(1);
    expect(s.daily.fresh).toBe(true);
    // 元信息
    expect(s.uid).toBe('1001');
    expect(Number.isFinite(s.generatedAt)).toBe(true);
  });

  it('topArtists 按收藏曲库计数降序', () => {
    const s = getRadioStats(holder.db, '1001');
    expect(s.topArtists[0]).toEqual({ name: 'Radiohead', count: 3 });
    expect(s.topArtists.map(a => a.name)).toEqual(['Radiohead', '张悬', 'Sigur Rós']);
    // 其他 uid 的 Other 不出现
    expect(s.topArtists.some(a => a.name === 'Other')).toBe(false);
  });

  it('空数据用户：全零安全默认值，不抛错', () => {
    const s = getRadioStats(holder.db, '3003');
    expect(s.cachedSongs).toBe(0);
    expect(s.recommended.playedCount).toBe(0);
    expect(s.recommended.scene).toBe('default');
    expect(s.recommended.explore).toBeNull();
    expect(s.likes.total).toBe(0);
    expect(s.feedback.total).toBe(0);
    expect(s.topArtists).toEqual([]);
    expect(s.daily.fresh).toBe(false);
    expect(s.daily.fetchedAt).toBe(0);
  });
});
