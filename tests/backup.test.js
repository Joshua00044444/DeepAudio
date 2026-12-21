import { describe, it, expect, beforeAll } from 'vitest';
import initSqlJs from 'sql.js';
import { SCHEMA, DBWrapper } from '../layer2-local-brain/state.js';
import { exportBackup, importBackup } from '../layer2-local-brain/backup.js';

let db;
beforeAll(async () => {
  const SQL = await initSqlJs();
  db = new DBWrapper(new SQL.Database());
  db.exec(SCHEMA);
});

describe('备份导出 / 导入', () => {
  it('只导出当前 uid 数据，且不包含 cookie', () => {
    db.prepare('INSERT OR REPLACE INTO ncm_songs (song_id,title,artist,album,source,added_at,uid) VALUES (?,?,?,?,?,?,?)').run('1', 'T1', 'A1', 'Al', 'liked', 111, 'u1');
    db.prepare('INSERT OR REPLACE INTO ncm_songs (song_id,title,artist,album,source,added_at,uid) VALUES (?,?,?,?,?,?,?)').run('2', 'T2', 'A2', 'Al', 'liked', 222, 'u2');
    db.prepare('INSERT OR REPLACE INTO local_likes (song_id,title,artist,album,liked_at,uid) VALUES (?,?,?,?,?,?)').run('1', 'T1', 'A1', 'Al', 333, 'u1');
    db.prepare('INSERT OR REPLACE INTO radio_sessions (uid,style,queue_json,played_json,last_batch_json,batch_size,scene,explore,updated_at) VALUES (?,?,?,?,?,?,?,?,?)').run('u1', '雨夜', '[]', '["1"]', '[]', 3, 'rainy', 60, 444);

    const backup = exportBackup(db, 'u1');
    expect(backup.success).toBe(true);
    expect(backup.tables.ncm_songs).toHaveLength(1);
    expect(backup.tables.ncm_songs[0].title).toBe('T1');
    expect(backup.tables.local_likes).toHaveLength(1);
    expect(backup.tables.radio_sessions[0].style).toBe('雨夜');
    // ★ v3.11.1: scene/explore 随会话导出
    expect(backup.tables.radio_sessions[0].scene).toBe('rainy');
    expect(backup.tables.radio_sessions[0].explore).toBe(60);
    expect(JSON.stringify(backup)).not.toContain('cookie');
  });

  it('导入覆盖当前 uid 数据、重映射 uid、跳过坏行，不影响其他用户', () => {
    const backup = exportBackup(db, 'u1');
    backup.tables.ncm_songs.push({ title: 'no-id' }); // 坏行跳过
    // 模拟恢复到另一个账号 u3
    const r = importBackup(db, 'u3', backup.tables);
    expect(r.imported.ncm_songs).toBe(1);
    expect(r.imported.local_likes).toBe(1);
    expect(r.totalSongs).toBe(1);

    const u3songs = db.prepare('SELECT * FROM ncm_songs WHERE uid = ?').all('u3');
    expect(u3songs[0].song_id).toBe('1');
    // 原 u1 数据仍在
    expect(db.prepare('SELECT * FROM ncm_songs WHERE uid = ?').all('u1')).toHaveLength(1);
    // u2 不受影响
    expect(db.prepare('SELECT * FROM ncm_songs WHERE uid = ?').all('u2')).toHaveLength(1);
    const radio = db.prepare('SELECT * FROM radio_sessions WHERE uid = ?').get('u3');
    expect(radio.style).toBe('雨夜');
    // ★ v3.11.1: scene/explore 重映射到导入用户
    expect(radio.scene).toBe('rainy');
    expect(radio.explore).toBe(60);
  });

  it('非法参数与空备份处理', () => {
    expect(() => importBackup(db, '', {})).toThrow('not_logged_in');
    expect(() => importBackup(db, 'u1', null)).toThrow('invalid backup');
    const r = importBackup(db, 'u4', {});
    expect(r.totalSongs).toBe(0);
    expect(r.imported.ncm_songs).toBe(0);
    // ★ v3.10.5: 空备份为 no-op，不清空任何本地表
    expect(db.prepare('SELECT COUNT(*) as cnt FROM ncm_songs').get().cnt).toBe(3);
  });

  it('★ v3.10.5: 部分备份只覆盖出现的表，缺失表本地数据保留', () => {
    // u1 有 1 首 ncm_songs + 1 条 local_likes；备份只含 local_likes
    const partial = { local_likes: [{ song_id: '9', title: 'T9', artist: 'A9', album: '', liked_at: 999 }] };
    const r = importBackup(db, 'u1', partial);
    expect(r.imported.local_likes).toBe(1);
    expect(r.imported.ncm_songs).toBe(0);
    // ncm_songs 未被误删
    expect(db.prepare('SELECT * FROM ncm_songs WHERE uid = ?').all('u1')).toHaveLength(1);
    // local_likes 被替换为备份内容
    const likes = db.prepare('SELECT * FROM local_likes WHERE uid = ?').all('u1');
    expect(likes).toHaveLength(1);
    expect(likes[0].song_id).toBe('9');
  });

  it('★ v3.10.5: 无法识别的备份对象为 no-op，不破坏现有数据', () => {
    const before = db.prepare('SELECT COUNT(*) as cnt FROM ncm_songs').get().cnt;
    const r = importBackup(db, 'u5', { foo: 'bar', ncm_songs: 'not-an-array' });
    expect(r.totalSongs).toBe(0);
    expect(db.prepare('SELECT COUNT(*) as cnt FROM ncm_songs').get().cnt).toBe(before);
  });
});
