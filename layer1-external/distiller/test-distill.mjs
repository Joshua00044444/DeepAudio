/**
 * 蒸馏引擎验证脚本
 * 注入模拟数据 → 执行蒸馏 → 输出结果
 *
 * Run: node layer1-external/distiller/test-distill.mjs
 */

import { initDB, getDB, closeDB } from '../../layer2-local-brain/state.js';
import { distill } from './engine.js';
import { profileToContextText } from './engine.js';

// 模拟数据：一批华语/日语/欧美艺人的歌曲
const MOCK_SONGS = [
  // 周杰伦 - 大量流行+R&B+中国风
  ...Array(80).fill(null).map((_, i) => ({
    song_id: `jay_${i}`, title: `周杰伦-歌曲${i}`, artist: '周杰伦',
    album: 'Jay Album', source: 'liked',
  })),
  // RADWIMPS - J-Rock
  ...Array(50).fill(null).map((_, i) => ({
    song_id: `rad_${i}`, title: `RADWIMPS-歌曲${i}`, artist: 'RADWIMPS',
    album: 'Rad Album', source: 'liked',
  })),
  // ODESZA - 电子
  ...Array(40).fill(null).map((_, i) => ({
    song_id: `odz_${i}`, title: `ODESZA-歌曲${i}`, artist: 'ODESZA',
    album: 'Odesza Album', source: 'liked',
  })),
  // Nujabes - 嘻哈/爵士/Lo-Fi
  ...Array(35).fill(null).map((_, i) => ({
    song_id: `nuj_${i}`, title: `Nujabes-歌曲${i}`, artist: 'Nujabes',
    album: 'Nujabes Album', source: 'playlist:Chill Study',
  })),
  // 五月天 - 摇滚
  ...Array(30).fill(null).map((_, i) => ({
    song_id: `may_${i}`, title: `五月天-歌曲${i}`, artist: '五月天',
    album: 'Mayday Album', source: 'playlist:Rock Anthems',
  })),
  // 陈奕迅 - 流行/粤语
  ...Array(45).fill(null).map((_, i) => ({
    song_id: `eason_${i}`, title: `陈奕迅-歌曲${i}`, artist: '陈奕迅',
    album: 'Eason Album', source: 'liked',
  })),
  // Hans Zimmer - OST
  ...Array(20).fill(null).map((_, i) => ({
    song_id: `hz_${i}`, title: `HansZimmer-歌曲${i}`, artist: 'Hans Zimmer',
    album: 'OST Album', source: 'playlist:Focus',
  })),
  // Lana Del Rey - 独立/流行
  ...Array(25).fill(null).map((_, i) => ({
    song_id: `lana_${i}`, title: `LanaDelRey-歌曲${i}`, artist: 'Lana Del Rey',
    album: 'Lana Album', source: 'history',
  })),
  // 新裤子 - 摇滚/电子
  ...Array(15).fill(null).map((_, i) => ({
    song_id: `newp_${i}`, title: `新裤子-歌曲${i}`, artist: '新裤子',
    album: 'NewPants Album', source: 'history',
  })),
  // 未知艺人 - 测试 fallback
  { song_id: 'unk_1', title: '未知歌曲', artist: '一个不存在的艺人名字', source: 'history' },
  { song_id: 'unk_2', title: '未知歌曲2', artist: '另一个未知', source: 'history' },
];

const MOCK_PLAYS = [
  // 早上 7-8 点听 energetic
  ...Array(15).fill(null).map(() => ({
    song_id: 'rad_0', title: 'RADWIMPS-歌曲0', artist: 'RADWIMPS',
    started_at: Date.now() - 86400000 + 7 * 3600000, source: 'llm_recommend',
  })),
  // 下午 14-16 点听 focus
  ...Array(12).fill(null).map(() => ({
    song_id: 'hz_0', title: 'HansZimmer-歌曲0', artist: 'Hans Zimmer',
    started_at: Date.now() - 86400000 + 14 * 3600000, source: 'scheduler',
  })),
  // 晚上 22 点听 lofi
  ...Array(10).fill(null).map(() => ({
    song_id: 'nuj_0', title: 'Nujabes-歌曲0', artist: 'Nujabes',
    started_at: Date.now() - 86400000 + 22 * 3600000, source: 'user_command',
  })),
  // 一些 skipped
  { song_id: 'jay_1', title: '周杰伦-歌曲1', artist: '周杰伦', started_at: Date.now() - 3600000,
    source: 'user_command', skip_reason: 'manual' },
  { song_id: 'jay_2', title: '周杰伦-歌曲2', artist: '周杰伦', started_at: Date.now() - 7200000,
    source: 'user_command', skip_reason: 'manual' },
  { song_id: 'eason_0', title: '陈奕迅-歌曲0', artist: '陈奕迅', started_at: Date.now() - 10800000,
    source: 'llm_recommend' },
];

async function main() {
  console.log('=== DeepAudio 蒸馏引擎测试 ===\n');

  // 1) 初始化 DB
  await initDB();
  const db = getDB();

  // 2) 清理旧数据
  db.prepare('DELETE FROM ncm_songs').run();
  db.prepare('DELETE FROM plays').run();
  db.prepare('DELETE FROM genre_cache').run();

  // 3) 注入模拟歌曲
  console.log(`注入 ${MOCK_SONGS.length} 首模拟歌曲...`);
  const insertSong = db.prepare(
    `INSERT OR REPLACE INTO ncm_songs (song_id, title, artist, album, source, added_at) VALUES (?, ?, ?, ?, ?, ?)`
  );
  for (const s of MOCK_SONGS) {
    insertSong.run(s.song_id, s.title, s.artist, s.album, s.source, Date.now());
  }

  // 4) 注入模拟播放记录
  console.log(`注入 ${MOCK_PLAYS.length} 条模拟播放记录...`);
  const insertPlay = db.prepare(
    `INSERT INTO plays (song_id, title, artist, source, started_at, skip_reason) VALUES (?, ?, ?, ?, ?, ?)`
  );
  for (const p of MOCK_PLAYS) {
    insertPlay.run(p.song_id, p.title, p.artist, p.source, p.started_at, p.skip_reason || null);
  }

  console.log('');

  // 5) 执行蒸馏
  const profile = await distill(db);

  // 6) 输出结果
  console.log('');
  console.log('=== 蒸馏结果 ===');
  console.log(`总歌曲数: ${profile.total_songs}`);
  console.log(`流派数: ${Object.keys(profile.genre_distribution).length}`);
  console.log(`Top 艺人: ${profile.top_artists.slice(0, 10).map(a => `${a.name}(${a.count})`).join(', ')}`);
  console.log('');
  console.log('--- LLM Context 摘要 ---');
  console.log(profileToContextText(profile));
  console.log('');

  // 7) 关闭 DB
  closeDB();
  console.log('✅ 蒸馏引擎测试通过！');
}

main().catch(e => {
  console.error('Test failed:', e);
  process.exit(1);
});
