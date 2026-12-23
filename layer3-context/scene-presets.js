/**
 * 场景/心情模板 + 探索度档位（★ v3.11.1）
 *
 * 纯逻辑模块（可单测）：
 * - SCENES：输入栏场景模板（default=自定义/自由输入，其余注入场景指令）
 * - EXPLORE_LEVELS：探索度档位 0/30/60/100（0=只听候选池内的熟悉歌，100=大胆探索新音乐）
 * - normalizeScene / normalizeExplore：参数越界安全回退（验收要求）
 * - explorePoolLimits：探索度 → 候选池构成（liked/daily 抽样配额）
 * - exploreInstruction：探索度 → LLM 指令文案
 */

export const SCENES = {
  default:  { key: 'default',  label: '默认',   prompt: '' },
  commute:  { key: 'commute',  label: '通勤',   prompt: '通勤路上：节奏适中、耐听、适合放空或跟唱的歌' },
  midnight: { key: 'midnight', label: '深夜',   prompt: '深夜时段：安静、情绪化、适合独处的歌，避免嘈杂edm' },
  rainy:    { key: 'rainy',    label: '雨天',   prompt: '雨天氛围：与雨声相融的抒情/后摇/Lo-Fi/爵士' },
  workout:  { key: 'workout',  label: '运动',   prompt: '运动场景：高能量、强节奏、带感的歌，BPM 偏高' },
  study:    { key: 'study',    label: '学习',   prompt: '学习/专注场景：以无人声、轻音乐、器乐为主，不易分心' },
};

export const EXPLORE_LEVELS = [0, 30, 60, 100];
export const DEFAULT_EXPLORE = 30;

/**
 * 场景参数归一化：非法值安全回退 default
 * @param {string} [key]
 * @returns {string} SCENES 的合法 key
 */
export function normalizeScene(key) {
  return SCENES[key] ? key : 'default';
}

/**
 * 探索度归一化：非法值回退 30；合法数字就近吸附到档位（平局取低档）
 * @param {number|string} [v]
 * @returns {number} 0 | 30 | 60 | 100
 */
export function normalizeExplore(v) {
  // null/undefined/空串视为「未提供」→ 默认档（注意 Number(null) === 0，需显式排除）
  if (v === null || v === undefined || v === '') return DEFAULT_EXPLORE;
  const n = Number(v);
  if (!Number.isFinite(n)) return DEFAULT_EXPLORE;
  let best = EXPLORE_LEVELS[0];
  let bestDist = Infinity;
  for (const level of EXPLORE_LEVELS) {
    const dist = Math.abs(n - level);
    if (dist < bestDist) { best = level; bestDist = dist; }
  }
  return best;
}

/**
 * 探索度 → 候选池抽样配额
 * explore 越高，候选池（收藏/每日推荐）配额越小 —— LLM 获得更大的自由探索空间
 * @param {number} explore
 * @returns {{ liked: number, daily: number }}
 */
export function explorePoolLimits(explore) {
  const e = normalizeExplore(explore);
  if (e <= 0)  return { liked: 24, daily: 24 };
  if (e <= 30) return { liked: 20, daily: 20 };
  if (e <= 60) return { liked: 14, daily: 18 };
  return { liked: 8, daily: 15 };
}

/**
 * 探索度 → LLM 指令文案（注入 Context Window）
 * @param {number} explore
 * @returns {string}
 */
export function exploreInstruction(explore) {
  const e = normalizeExplore(explore);
  switch (e) {
    case 0:   return '本批歌曲全部从上方候选池（收藏/每日推荐）中选，不要推荐候选池之外的新歌';
    case 30:  return '本批约七成从候选池中选，最多一两首可探索候选池之外的新音乐';
    case 60:  return '本批候选池内外大致各半，探索时保持与场景氛围一致';
    case 100: return '位置硬约束：play 数组中靠前的歌曲（第 1、2 首）source 必须标注「探索」（候选池与每日推荐之外的新歌），仅最后一首可来自候选池；优先推荐确知的高质量歌曲而非冷门凑数';
    default:  return '';
  }
}
