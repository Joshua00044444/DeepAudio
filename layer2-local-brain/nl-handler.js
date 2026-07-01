/**
 * 自然语言处理统一模块 — NL Handler
 *
 * 统一 CLI (repl.js) 和 GUI (main.js) 的 NL 处理逻辑，
 * 实现三层降级推荐 + 推荐歌曲虚实映射。
 *
 * v3.1 新增
 */

import logger from './logger.js';

/**
 * @typedef {import('../layer3-context/parser.js').Decision} Decision
 *
 * @typedef {{ song_id: string, title: string, artist: string, url?: string, source: string, match_method?: string }} ResolvedTrack
 *
 * @typedef {Object} NLResult
 * @property {boolean} success
 * @property {Decision} decision
 * @property {ResolvedTrack[]} tracks
 * @property {'llm'|'rules'|'search'} mode
 * @property {number} latency_ms
 * @property {string} [error]
 */

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

/**
 * 处理自然语言输入 → LLM 决策 → 歌曲播放
 *
 * @param {string} userInput - 用户自然语言输入
 * @param {Object} [options]
 * @param {Function} [options.onSay] - DJ 播报回调
 * @param {Function} [options.onTracks] - 歌曲解析完成回调
 * @param {Function} [options.onError] - 错误回调
 * @returns {Promise<NLResult>}
 */
export async function handleNaturalLanguage(userInput, options = {}) {
  const start = Date.now();

  try {
    // 1) LLM 决策
    const { callLLM } = await import('./deepseek.js');
    const { decision, mode, latency_ms: llmLatency } = await callLLM({ userInput });

    logger.info(`nl-handler: LLM decision ready (${llmLatency}ms)`, {
      sayLen: decision.say?.length,
      playCount: decision.play?.length,
      reason: decision.reason?.slice(0, 60),
    });

    // 回调：DJ 播报
    if (decision.say && options.onSay) {
      options.onSay(decision.say);
    }

    // 2) 歌曲虚实映射
    const tracks = await resolvePlayableTracks(decision.play || []);
    const decisionMode = mode === 'llm' ? 'llm' : 'rules';

    if (tracks.length > 0) {
      // 回调：歌曲就绪
      if (options.onTracks) {
        options.onTracks(tracks, decision);
      }

      // 3) 播放
      const { play } = await import('./player.js');
      await play(tracks);

      return {
        success: true,
        decision,
        tracks,
        mode: decisionMode,
        latency_ms: Date.now() - start,
      };
    }

    // 无可用歌曲 → 基于偏好搜索兜底
    logger.warn('nl-handler: no playable tracks resolved, using preference search');
    const fallbackTracks = await preferenceSearch(userInput);

    if (fallbackTracks.length > 0) {
      if (options.onTracks) {
        options.onTracks(fallbackTracks, decision);
      }
      const { play } = await import('./player.js');
      await play(fallbackTracks);
    }

    return {
      success: true,
      decision,
      tracks: fallbackTracks,
      mode: 'search',
      latency_ms: Date.now() - start,
    };
  } catch (err) {
    logger.error('nl-handler: failed', { error: err.message });

    // 终极降级：直接搜索
    try {
      const results = await directSearch(userInput);
      if (results.length > 0) {
        const { play } = await import('./player.js');
        await play(results.map(r => ({
          song_id: r.song_id,
          title: r.title,
          artist: r.artist,
          duration_ms: r.duration_ms,
          source: 'user_command',
        })));
        return {
          success: true,
          decision: { say: '找到了这些歌曲～', play: results, reason: '直接搜索匹配', segue: 'cross' },
          tracks: results.map(r => ({ ...r, source: 'user_command', match_method: 'direct_search' })),
          mode: 'search',
          latency_ms: Date.now() - start,
        };
      }
    } catch (searchErr) {
      logger.error('nl-handler: direct search also failed', { error: searchErr.message });
    }

    if (options.onError) options.onError(err);
    return {
      success: false,
      decision: { say: '', play: [], reason: '', segue: 'cross' },
      tracks: [],
      mode: 'llm',
      latency_ms: Date.now() - start,
      error: err.message,
    };
  }
}

// ---------------------------------------------------------------------------
// 三层降级：LLM 推荐 → 真实可播放歌曲映射
// ---------------------------------------------------------------------------

/**
 * 将 LLM 推荐的歌曲列表映射为真实可播放的歌曲
 *
 * 三层降级策略：
 *   1. 精确 ID 匹配 → getBestUrl()
 *   2. 模糊搜索 → search(title + artist) → getBestUrl()
 *   3. 偏好推荐 → 基于蒸馏画像搜索
 *
 * @param {Array<{song_id: string, title?: string, artist?: string}>} playList
 * @returns {Promise<ResolvedTrack[]>}
 */
async function resolvePlayableTracks(playList) {
  if (!playList || playList.length === 0) return [];

  const { getBestUrl, search, getSongDetail } = await import('../layer1-external/music/netease.js');
  const tracks = [];

  for (const s of playList) {
    let resolved = null;

    // ── Layer 1: 精确 ID 匹配 ──
    if (isRealSongId(s.song_id)) {
      const urlResult = await getBestUrl(s.song_id);
      if (urlResult?.url) {
        // 获取真实歌曲信息（覆盖 LLM 可能的错误）
        const details = await getSongDetail([s.song_id]).catch(() => []);
        if (details.length > 0) {
          resolved = {
            song_id: String(details[0].id),
            title: details[0].name || s.title,
            artist: (details[0].ar || []).map(a => a.name).join('/'),
            url: urlResult.url,
            source: 'llm_recommend',
            match_method: 'exact_id',
          };
        } else {
          resolved = {
            song_id: s.song_id, title: s.title || '', artist: s.artist || '',
            url: urlResult.url, source: 'llm_recommend', match_method: 'exact_id',
          };
        }
      }
    }

    // ── Layer 2: 模糊搜索（歌名 + 艺人） ──
    if (!resolved) {
      const query = [s.title, s.artist].filter(Boolean).join(' ');
      if (query.trim()) {
        const results = await search(query, 5).catch(() => []);
        if (results.length > 0) {
          const best = findBestMatch(results, s.title || '');
          const urlResult = await getBestUrl(best.song_id).catch(() => null);
          if (urlResult?.url) {
            resolved = {
              ...best,
              url: urlResult.url,
              source: 'llm_recommend',
              match_method: 'fuzzy_search',
            };
          }
        }
      }
    }

    // ── Layer 3: 偏好推荐（蒸馏画像 Top 艺人） ──
    if (!resolved) {
      try {
        const { getTasteProfile } = await import('../layer1-external/distiller/engine.js');
        const profile = getTasteProfile();
        const topArtist = profile.top_artists?.[0]?.name;
        if (topArtist) {
          const results = await search(topArtist, 3).catch(() => []);
          for (const r of results) {
            const urlResult = await getBestUrl(r.song_id).catch(() => null);
            if (urlResult?.url) {
              resolved = {
                ...r,
                url: urlResult.url,
                source: 'llm_fallback',
                match_method: 'preference_top_artist',
              };
              break;
            }
          }
        }
      } catch { /* ignore */ }
    }

    if (resolved) {
      tracks.push(resolved);
    } else {
      logger.warn(`resolvePlayableTracks: could not resolve "${s.title || s.song_id}"`);
    }
  }

  return tracks;
}

// ---------------------------------------------------------------------------
// 兜底搜索
// ---------------------------------------------------------------------------

async function preferenceSearch(userInput) {
  try {
    const { getTasteProfile } = await import('../layer1-external/distiller/engine.js');
    const profile = getTasteProfile();
    const { search, getBestUrl } = await import('../layer1-external/music/netease.js');

    // 从用户输入提取关键词
    const keywords = extractKeywords(userInput);
    const topArtist = profile.top_artists?.[0]?.name;
    const query = keywords || topArtist || '流行';

    const results = await search(query, 5);
    const tracks = [];
    for (const r of results) {
      const urlResult = await getBestUrl(r.song_id).catch(() => null);
      if (urlResult?.url) {
        tracks.push({
          ...r, url: urlResult.url, source: 'preference_fallback', match_method: 'preference_search',
        });
      }
    }
    return tracks;
  } catch {
    return [];
  }
}

async function directSearch(userInput) {
  try {
    const { search, getBestUrl } = await import('../layer1-external/music/netease.js');
    const results = await search(userInput, 5);
    const tracks = [];
    for (const r of results.slice(0, 3)) {
      const urlResult = await getBestUrl(r.song_id).catch(() => null);
      if (urlResult?.url) {
        tracks.push({ ...r, url: urlResult.url });
      }
    }
    return tracks;
  } catch {
    return [];
  }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function isRealSongId(id) {
  return /^\d{6,15}$/.test(String(id));
}

function findBestMatch(results, targetTitle) {
  if (!targetTitle || results.length === 1) return results[0];
  const target = targetTitle.toLowerCase();
  for (const r of results) {
    const title = (r.title || '').toLowerCase();
    if (title.includes(target) || target.includes(title)) return r;
  }
  return results[0];
}

function extractKeywords(input) {
  if (!input) return '';
  const cleaned = input.replace(/[，。！？、；：""''（）\s]+/g, ' ').trim();
  const stops = new Set([
    '来点', '想听', '播放', '推荐', '放', '来', '点', '适合', '的', '一首',
    '一个', '一下', '给我', '帮我', '请', '现在', '可以', '能不能', '吧',
    '些', '首', '几', '当前', '现在', '适合', '下雨天', '写代码', '跑步',
    '工作', '学习', '睡觉', '放松', '休息',
  ]);
  const words = cleaned.split(' ').filter(w => w.length > 0 && !stops.has(w));
  return words.slice(0, 3).join(' ');
}
