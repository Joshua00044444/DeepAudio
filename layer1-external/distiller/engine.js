/**
 * 品味蒸馏引擎 — 核心模块
 *
 * ★ v3.3 修复: 按 UID 隔离蒸馏数据，仅查询 source='liked' 的网易云歌曲。
 *   plays 表已废弃（v3.3），hourly_preference/skip_rate 改为从 local_likes 推导。
 *   novelty_preference 改为基于 local_likes 与 ncm_songs 的差异计算。
 *
 * 蒸馏结果仅传统计摘要给 DeepSeek，不传原始歌曲列表（隐私保护）。
 *
 * 对应需求：NCM-005, NCM-006, NCM-007
 * 对应开发文档：§6.1
 */

import logger from '../../layer2-local-brain/logger.js';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getArtistsGenresBatch } from './genre-map.js';
import { getDB } from '../../layer2-local-brain/state.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT_PATH = join(__dirname, 'taste-profile.json');

// ---------------------------------------------------------------------------
// Types (JSDoc)
// ---------------------------------------------------------------------------

/**
 * @typedef {Object} TasteProfile
 * @property {number} total_songs
 * @property {Object<string, number>} genre_distribution
 * @property {Array<{name: string, count: number, genres: string[]}>} top_artists
 * @property {Object<string, string[]>} hourly_preference
 * @property {Array<{mood: string, artists: string[], weight: number}>} mood_clusters
 * @property {number} skip_rate
 * @property {number} novelty_preference
 */

// ---------------------------------------------------------------------------
// Default profile
// ---------------------------------------------------------------------------

function emptyProfile() {
  return {
    total_songs: 0,
    genre_distribution: {},
    top_artists: [],
    hourly_preference: {},
    mood_clusters: [],
    skip_rate: 0,
    novelty_preference: 0.5,
  };
}

// ---------------------------------------------------------------------------
// Mood tag mapping (genre → mood tags)
// ---------------------------------------------------------------------------

/**
 * 流派 → 心情标签映射
 */
const GENRE_MOOD_MAP = {
  '流行': ['pop vibe', 'upbeat'],
  '摇滚': ['energetic', 'power'],
  '民谣': ['acoustic', 'calm', 'nostalgic'],
  '说唱': ['energetic', 'street', 'power'],
  'R&B': ['chill', 'smooth', 'romantic'],
  '电子': ['electronic', 'focus', 'energetic'],
  '爵士': ['chill', 'sophisticated', 'night'],
  '古典': ['focus', 'calm', 'sophisticated'],
  '金属': ['energetic', 'power', 'intense'],
  '朋克': ['energetic', 'rebellious'],
  '蓝调': ['smooth', 'night', 'nostalgic'],
  '放克': ['groovy', 'upbeat', 'energetic'],
  '灵魂': ['smooth', 'romantic', 'nostalgic'],
  '舞曲': ['energetic', 'upbeat', 'party'],
  '独立': ['indie', 'chill', 'alternative'],
  '古风': ['nostalgic', 'elegant', 'calm'],
  '中国风': ['nostalgic', 'elegant', 'calm'],
  '世界音乐': ['exotic', 'calm', 'world'],
  '雷鬼': ['chill', 'laid-back', 'beach'],
  '新世纪': ['calm', 'focus', 'spiritual'],
  '轻音乐': ['calm', 'focus', 'relaxing'],
  'OST': ['cinematic', 'emotional', 'epic'],
  '纯音乐': ['focus', 'calm', 'relaxing'],
  'Lo-Fi': ['chill', 'focus', 'lofi'],
  'J-Pop': ['upbeat', 'energetic', 'japanese'],
  'J-Rock': ['energetic', 'japanese', 'power'],
  'K-Pop': ['upbeat', 'energetic', 'dance'],
  '后摇': ['atmospheric', 'emotional', 'focus'],
  '梦泡': ['dreamy', 'chill', 'ethereal'],
  'Shoegaze': ['dreamy', 'noisy', 'ethereal'],
  '氛围': ['ambient', 'calm', 'focus'],
  '迷幻': ['psychedelic', 'trippy', 'experimental'],
  'Trip-Hop': ['chill', 'dark', 'atmospheric'],
  'Synthwave': ['retro', 'energetic', 'focus'],
  'House': ['upbeat', 'dance', 'groovy'],
  'Trance': ['energetic', 'trance', 'uplifting'],
  'Techno': ['dark', 'focus', 'industrial'],
  'Drum&Bass': ['energetic', 'intense', 'fast'],
  '粤语': ['nostalgic', 'cantonese', 'classic'],
  '数学摇滚': ['complex', 'energetic', 'math'],
};

/**
 * 时段 → 默认心情标签
 */
const HOUR_MOOD_DEFAULT = {
  '0': ['night', 'chill'],
  '1': ['night', 'chill'],
  '2': ['night', 'dark'],
  '3': ['night', 'ambient'],
  '4': ['night', 'ambient'],
  '5': ['dawn', 'calm'],
  '6': ['morning', 'fresh'],
  '7': ['morning', 'energetic'],
  '8': ['morning', 'upbeat'],
  '9': ['focus', 'productive'],
  '10': ['focus'],
  '11': ['focus'],
  '12': ['break', 'relaxing'],
  '13': ['focus', 'relaxing'],
  '14': ['focus'],
  '15': ['focus'],
  '16': ['focus', 'upbeat'],
  '17': ['evening', 'upbeat'],
  '18': ['evening', 'relaxing'],
  '19': ['evening', 'chill'],
  '20': ['night', 'chill'],
  '21': ['night', 'chill'],
  '22': ['night', 'lofi'],
  '23': ['night', 'lofi'],
};

// ---------------------------------------------------------------------------
// Main distill function
// ---------------------------------------------------------------------------

/**
 * 执行品味蒸馏
 *
 * ★ v3.3 修复: 按 UID 隔离，仅蒸馏当前用户的 ncm_songs(source='liked') 数据。
 *   hourly_preference/skip_rate 从 local_likes 表推导（plays 表已废弃）。
 *   novelty_preference 基于 local_likes 中不在 ncm_songs 中的歌曲占比。
 *
 * @param {Object} db - DBWrapper 实例
 * @param {string} [uid] - 当前登录用户 UID（v3.3 新增）
 * @returns {Promise<TasteProfile>}
 */
export async function distill(db, uid) {
  const startTime = Date.now();
  logger.info(`distill: ============ starting taste distillation (uid=${uid || '(none)'}) ============`);

  const profile = emptyProfile();

  try {
    // Step 0: 获取歌曲总数（★ v3.3: 按 UID + source='liked' 过滤）
    const countRow = uid
      ? db.prepare("SELECT COUNT(*) as cnt FROM ncm_songs WHERE source = 'liked' AND uid = ?").get(uid)
      : db.prepare("SELECT COUNT(*) as cnt FROM ncm_songs WHERE source = 'liked'").get();
    profile.total_songs = countRow?.cnt || 0;

    if (profile.total_songs === 0) {
      logger.warn('distill: no liked songs in ncm_songs — returning empty profile');
      saveProfile(profile, db, uid);
      return profile;
    }

    logger.info(`distill: processing ${profile.total_songs} songs...`);

    // Step 1: 按艺人聚合（★ v3.3: 按 UID + source='liked' 过滤）
    const artistRows = uid
      ? db.prepare(`
        SELECT artist, COUNT(*) as cnt
        FROM ncm_songs
        WHERE source = 'liked' AND uid = ? AND artist IS NOT NULL AND artist != ''
        GROUP BY artist
        ORDER BY cnt DESC
      `).all(uid)
      : db.prepare(`
        SELECT artist, COUNT(*) as cnt
        FROM ncm_songs
        WHERE source = 'liked' AND artist IS NOT NULL AND artist != ''
        GROUP BY artist
        ORDER BY cnt DESC
      `).all();

    const artists = artistRows.map(r => r.artist);
    const artistCounts = {};
    for (const r of artistRows) {
      artistCounts[r.artist] = r.cnt;
    }

    logger.info(`distill: ${artists.length} unique artists — resolving genres...`);

    // Step 2: 流派映射（批量并发）
    const genreMap = await getArtistsGenresBatch(artists);

    // Step 3: 计算 genre_distribution
    const genreTotal = {};  // 加权计数
    let totalWeighted = 0;

    for (const r of artistRows) {
      const genres = genreMap.get(r.artist);
      const genreList = (genres && genres.genres.length > 0) ? genres.genres : ['其他'];
      const weight = r.cnt;  // 按歌曲数加权

      for (const g of genreList) {
        genreTotal[g] = (genreTotal[g] || 0) + weight / genreList.length;
        totalWeighted += weight / genreList.length;
      }
    }

    // 归一化
    for (const g of Object.keys(genreTotal)) {
      genreTotal[g] = totalWeighted > 0
        ? Math.round((genreTotal[g] / totalWeighted) * 1000) / 1000
        : 0;
    }
    profile.genre_distribution = genreTotal;

    // Step 4: top_artists (top 50)
    profile.top_artists = artistRows.slice(0, 50).map(r => ({
      name: r.artist,
      count: r.cnt,
      genres: genreMap.get(r.artist)?.genres || ['其他'],
    }));

    // Step 5: hourly_preference（★ v3.3: 从 local_likes 的 liked_at 推导时段偏好）
    try {
      const hourlyRows = uid
        ? db.prepare(`
          SELECT
            CAST(strftime('%H', liked_at / 1000, 'unixepoch') AS INTEGER) as hour,
            artist,
            COUNT(*) as plays
          FROM local_likes
          WHERE uid = ? AND artist IS NOT NULL AND artist != ''
          GROUP BY hour, artist
          ORDER BY hour, plays DESC
        `).all(uid)
        : db.prepare(`
          SELECT
            CAST(strftime('%H', liked_at / 1000, 'unixepoch') AS INTEGER) as hour,
            artist,
            COUNT(*) as plays
          FROM local_likes
          WHERE artist IS NOT NULL AND artist != ''
          GROUP BY hour, artist
          ORDER BY hour, plays DESC
        `).all();

      const hourlyMap = {};
      for (const r of hourlyRows) {
        const h = String(r.hour);
        if (!hourlyMap[h]) hourlyMap[h] = new Map();
        hourlyMap[h].set(r.artist, (hourlyMap[h].get(r.artist) || 0) + r.plays);
      }

      // 每个时段取 top 3 艺人，推导 mood
      profile.hourly_preference = {};
      for (const [hour, artistPlays] of Object.entries(hourlyMap)) {
        const topArtists = [...artistPlays.entries()]
          .sort(([, a], [, b]) => b - a)
          .slice(0, 3);

        const moods = new Set();
        // 加入时段默认 mood
        if (HOUR_MOOD_DEFAULT[hour]) {
          HOUR_MOOD_DEFAULT[hour].forEach(m => moods.add(m));
        }
        // 从 top 艺人流派推导 mood
        for (const [artist] of topArtists) {
          const gi = genreMap.get(artist);
          if (gi && gi.genres) {
            for (const g of gi.genres) {
              const moodTags = GENRE_MOOD_MAP[g];
              if (moodTags) moodTags.forEach(m => moods.add(m));
            }
          }
        }

        profile.hourly_preference[hour] = [...moods].slice(0, 5);
      }

      logger.info(`distill: hourly_preference from local_likes — ${Object.keys(profile.hourly_preference).length} hours`);
    } catch (e) {
      logger.warn('distill: hourly_preference skipped (no local_likes data)', { error: e.message });
    }

    // Step 6: mood_clusters (基于 genre + hourly 聚类)
    profile.mood_clusters = buildMoodClusters(artistRows, genreMap, profile.hourly_preference);

    // Step 7: skip_rate（★ v3.3: plays 表已废弃，skip_rate 置 0 并标注数据源变更）
    // 注: v3.3 移除了播放历史记录（recordPlay），无法计算真实跳过率
    // 保留字段以兼容 LLM context 格式，但值固定为 0
    profile.skip_rate = 0;
    logger.debug('distill: skip_rate = 0 (plays table deprecated in v3.3)');

    // Step 8: novelty_preference（★ v3.3: 基于 local_likes 中不在 ncm_songs 的歌曲占比）
    // 衡量用户在平台内喜欢了哪些网易云库之外的歌曲（探索倾向）
    try {
      const noveltyRow = uid
        ? db.prepare(`
          SELECT
            (SELECT COUNT(*) FROM local_likes WHERE uid = ?) as likes_total,
            (SELECT COUNT(*) FROM local_likes WHERE uid = ? AND song_id NOT IN (
              SELECT song_id FROM ncm_songs WHERE source = 'liked' AND uid = ?
            )) as novel
        `).get(uid, uid, uid)
        : db.prepare(`
          SELECT
            (SELECT COUNT(*) FROM local_likes) as likes_total,
            (SELECT COUNT(*) FROM local_likes WHERE song_id NOT IN (
              SELECT song_id FROM ncm_songs WHERE source = 'liked'
            )) as novel
        `).get();

      if (noveltyRow && noveltyRow.likes_total > 0) {
        profile.novelty_preference = Math.round((noveltyRow.novel / noveltyRow.likes_total) * 1000) / 1000;
        logger.info(`distill: novelty_preference = ${profile.novelty_preference} (${noveltyRow.novel}/${noveltyRow.likes_total} local_likes not in ncm_songs)`);
      } else {
        // 无 local_likes 数据时，默认 0.5（中性）
        profile.novelty_preference = 0.5;
      }
    } catch (e) {
      logger.warn('distill: novelty_preference skipped', { error: e.message });
      profile.novelty_preference = 0.5;
    }

    // 持久化（★ v3.7.0: 按 UID 隔离写入）
    saveProfile(profile, db, uid);

    const elapsed = Date.now() - startTime;
    logger.info(`distill: completed in ${elapsed}ms`);
    logger.info(`  songs: ${profile.total_songs} | genres: ${Object.keys(profile.genre_distribution).length} | artists: ${profile.top_artists.length}`);

  } catch (e) {
    logger.error('distill: failed', { error: e.message, stack: e.stack });
  }

  return profile;
}

// ---------------------------------------------------------------------------
// Mood clustering
// ---------------------------------------------------------------------------

/**
 * 构建情感聚类
 */
function buildMoodClusters(artistRows, genreMap, hourlyPreference) {
  // 聚合每个 mood 下的艺人
  const moodArtists = {};
  const moodWeights = {};

  for (const r of artistRows) {
    const gi = genreMap.get(r.artist);
    if (!gi || !gi.genres) continue;

    for (const genre of gi.genres) {
      const moodTags = GENRE_MOOD_MAP[genre];
      if (!moodTags) continue;

      for (const mood of moodTags) {
        if (!moodArtists[mood]) {
          moodArtists[mood] = [];
          moodWeights[mood] = 0;
        }
        moodArtists[mood].push(r.artist);
        moodWeights[mood] += r.cnt;
      }
    }
  }

  // 去重艺人和归一化权重
  const totalWeight = Object.values(moodWeights).reduce((s, w) => s + w, 0);

  const clusters = Object.entries(moodArtists)
    .map(([mood, artists]) => ({
      mood,
      artists: [...new Set(artists)].slice(0, 15),
      weight: totalWeight > 0
        ? Math.round((moodWeights[mood] / totalWeight) * 1000) / 1000
        : 0,
    }))
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 12);

  return clusters;
}

// ---------------------------------------------------------------------------
// Persistence
// ---------------------------------------------------------------------------

/**
 * 保存蒸馏画像到 DB（按 UID 隔离）；仅无 UID（匿名/兼容模式）时额外写 taste-profile.json
 * ★ v3.7.0: 修复多账号互相覆盖（原固定写 id=1 单行）
 */
function saveProfile(profile, db, uid) {
  const effectiveUid = uid || '';

  // 仅在无 UID 场景写兼容文件，避免把 A 的画像留在文件里被 B 读到
  if (!effectiveUid) {
    try {
      writeFileSync(OUTPUT_PATH, JSON.stringify(profile, null, 2), 'utf-8');
      logger.debug('saveProfile: written to taste-profile.json');
    } catch (e) {
      logger.error('saveProfile: file write failed', { error: e.message });
    }
  }

  // 写 taste_profile 表（uid 为主键）
  if (db) {
    try {
      db.prepare(
        `INSERT OR REPLACE INTO taste_profile
         (uid, genre_distribution, top_artists, hourly_preference, mood_clusters, total_songs, skip_rate, novelty_preference, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        effectiveUid,
        JSON.stringify(profile.genre_distribution || {}),
        JSON.stringify(profile.top_artists || []),
        JSON.stringify(profile.hourly_preference || {}),
        JSON.stringify(profile.mood_clusters || []),
        profile.total_songs || 0,
        profile.skip_rate || 0,
        typeof profile.novelty_preference === 'number' ? profile.novelty_preference : 0.5,
        Date.now()
      );
      logger.debug(`saveProfile: written to taste_profile table (uid=${effectiveUid || '(guest)'})`);
    } catch (e) {
      logger.error('saveProfile: DB write failed', { error: e.message });
    }
  }
}

// ---------------------------------------------------------------------------
// Read / incremental
// ---------------------------------------------------------------------------

/**
 * 获取蒸馏画像
 * ★ v3.7.0: 优先读取 DB 中该 UID 的画像（多账号隔离）；仅匿名/兼容模式回退到 JSON 文件
 * @param {string} [uid] - 用户 UID；不传等同于 ''（兼容 guest/文件模式）
 * @returns {TasteProfile}
 */
export function getTasteProfile(uid) {
  const effectiveUid = uid || '';

  try {
    const db = getDB();
    const row = db.prepare(
      `SELECT genre_distribution, top_artists, hourly_preference, mood_clusters, total_songs, skip_rate, novelty_preference
       FROM taste_profile WHERE uid = ?`
    ).get(effectiveUid);
    if (row) {
      return {
        total_songs: row.total_songs || 0,
        genre_distribution: safeParse(row.genre_distribution, {}),
        top_artists: safeParse(row.top_artists, []),
        hourly_preference: safeParse(row.hourly_preference, {}),
        mood_clusters: safeParse(row.mood_clusters, []),
        skip_rate: row.skip_rate || 0,
        novelty_preference: typeof row.novelty_preference === 'number' ? row.novelty_preference : 0.5,
      };
    }
  } catch (e) { /* DB not initialized */ }

  // 仅匿名/兼容模式回退到历史 JSON 文件
  if (!effectiveUid && existsSync(OUTPUT_PATH)) {
    try {
      const raw = readFileSync(OUTPUT_PATH, 'utf-8');
      return JSON.parse(raw);
    } catch (e) {
      logger.error('getTasteProfile: parse failed', { error: e.message });
    }
  }
  return emptyProfile();
}

function safeParse(raw, fallback) {
  if (!raw) return fallback;
  try { return JSON.parse(raw); } catch { return fallback; }
}

/**
 * 增量更新（当前为全量重算，P1 优化为增量）
 * @param {Object} db
 * @param {string} [uid] - 当前登录用户 UID（v3.3 新增）
 * @returns {Promise<TasteProfile>}
 */
export async function incrementalUpdate(db, uid) {
  logger.info('incrementalUpdate: running full distill (incremental not yet implemented)');
  return distill(db, uid);
}

// ---------------------------------------------------------------------------
// LLM context text
// ---------------------------------------------------------------------------

/**
 * 将蒸馏画像格式化为 LLM Context 摘要文本
 * 隐私保护：仅传统计摘要，不含原始歌曲列表
 *
 * @param {TasteProfile} profile
 * @returns {string}
 */
export function profileToContextText(profile) {
  const topArtists = (profile.top_artists || [])
    .slice(0, 10)
    .map(a => `${a.name}(x${a.count})`)
    .join(' | ');

  const genres = Object.entries(profile.genre_distribution || {})
    .sort(([, a], [, b]) => b - a)
    .slice(0, 8)
    .map(([g, p]) => `${g} ${(p * 100).toFixed(0)}%`)
    .join(' | ');

  const hourly = Object.entries(profile.hourly_preference || {})
    .slice(0, 5)
    .map(([h, moods]) => `${h}:00 ${moods.slice(0, 3).join('/')}`)
    .join(' | ');

  const topMoods = (profile.mood_clusters || [])
    .slice(0, 4)
    .map(m => `${m.mood}(${(m.weight * 100).toFixed(0)}%)`)
    .join(' | ');

  return [
    '=== 用户音乐画像（基于网易云蒸馏数据） ===',
    `- 收藏歌曲：${(profile.total_songs || 0).toLocaleString()} 首`,
    genres ? `- 流派偏好：${genres}` : '- 流派偏好：暂无数据',
    topArtists ? `- Top 艺人：${topArtists}` : '- Top 艺人：暂无数据',
    hourly ? `- 时段偏好（基于平台内喜爱）：${hourly}` : '',
    topMoods ? `- 情感聚类：${topMoods}` : '',
    `- 探索偏好：${((profile.novelty_preference || 0) * 100).toFixed(0)}%（平台内喜爱中非网易云库歌曲占比）`,
  ].filter(Boolean).join('\n');
}
