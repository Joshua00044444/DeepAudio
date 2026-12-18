/**
 * 增量 JSON "say" 字段解码器（★ v3.11.0 流式输出）
 *
 * DeepSeek 流式返回的是 JSON 原文的 delta 切片。本模块用状态机在
 * delta 流中定位顶层 "say" 键的字符串值，逐字符解码并输出「累计文本」，
 * 使首句 DJ 播报可以在完整 JSON 就绪前先上屏。
 *
 * 设计约束：
 * - 任意 chunk 切分下结果一致（键名/冒号/引号/转义序列/UTF-16 代理对都可能被切开）
 * - 只匹配作为「键」出现的 "say"（其余字符串内部出现 say 字样不误触发；
 *   若误匹配到同形值字符串，afterKey 阶段遇非冒号字符会自愈回扫描）
 * - 解码 JSON 转义：\n \t \r \b \f \" \\ \/ \uXXXX（含代理对组合）
 * - 输出为累计文本，末尾不残留半个未配对的高位代理（emoji 安全）
 * - 容错优先：非法/不完整输入尽量不抛错，无 "say" 键时输出空
 */

const TAIL_N = 5; // '"say"'.length

const SIMPLE_ESCAPES = {
  n: '\n', t: '\t', r: '\r', b: '\b', f: '\f',
  '"': '"', '\\': '\\', '/': '/',
};

export function createSayStreamParser() {
  let phase = 'seek'; // seek → afterKey → open → collect → done
  let inStr = false;  // seek 阶段：当前是否位于任意 JSON 字符串内部
  let esc = false;    // seek 阶段：字符串内转义标记（\" 不算闭引号）
  let tail = '';      // 最近 TAIL_N 个 UTF-16 单元，用于键名匹配
  let escKind = null; // collect 阶段：null | 'simple' | 'u'
  let hexBuf = '';    // collect 阶段：\uXXXX 已累积的 hex
  let out = '';       // 已解码的 say 文本（累计）
  let lastEmit = '';  // 上一次实际输出的文本（去重：say 闭合后不再重复吐全文）

  function seekUnit(u) {
    if (esc) { esc = false; return; }
    if (inStr) {
      if (u === '\\') { esc = true; return; }
      if (u === '"') {
        inStr = false;
        // 在「字符串闭引号」时刻判定：完整字符串内容恰为 say 才可能是键
        if (tail === '"say"') phase = 'afterKey';
      }
    } else if (u === '"') {
      inStr = true;
    }
  }

  function afterKeyUnit(u) {
    if (u === ':') { phase = 'open'; return; }
    if (!/\s/.test(u)) phase = 'seek'; // 逗号/右括号等 → 误匹配，自愈回扫描
  }

  function openUnit(u) {
    if (/\s/.test(u)) return;
    if (u === '"') {
      phase = 'collect';
      out = '';
      escKind = null;
      hexBuf = '';
      return;
    }
    phase = 'seek'; // 值不是字符串（如数字）→ 放弃
  }

  function collectUnit(u) {
    if (escKind === 'simple') {
      if (u === 'u') { escKind = 'u'; hexBuf = ''; return; }
      out += SIMPLE_ESCAPES[u] !== undefined ? SIMPLE_ESCAPES[u] : u; // 未知转义宽松原样
      escKind = null;
      return;
    }
    if (escKind === 'u') {
      hexBuf += u;
      if (hexBuf.length >= 4) {
        const code = parseInt(hexBuf.slice(0, 4), 16);
        if (!Number.isNaN(code)) out += String.fromCharCode(code);
        escKind = null;
        hexBuf = '';
      }
      return;
    }
    if (u === '\\') { escKind = 'simple'; return; }
    if (u === '"') { phase = 'done'; return; }
    out += u;
  }

  function pushUnit(u) {
    tail = (tail + u).slice(-TAIL_N);
    switch (phase) {
      case 'seek': return seekUnit(u);
      case 'afterKey': return afterKeyUnit(u);
      case 'open': return openUnit(u);
      case 'collect': return collectUnit(u);
      // done：忽略后续
    }
  }

  // 末尾若是未配对的高位代理，先扣下不输出，等低位代理到齐
  function safeOut() {
    const n = out.length;
    if (n === 0) return '';
    const last = out.charCodeAt(n - 1);
    if (last >= 0xD800 && last <= 0xDBFF) return out.slice(0, n - 1);
    return out;
  }

  return {
    /**
     * 喂入一段原始 JSON delta
     * @param {string} deltaText
     * @returns {string} say 字段的累计解码文本（无新增内容时为空串）
     */
    push(deltaText) {
      if (typeof deltaText !== 'string' || phase === 'done') return '';
      for (const u of deltaText) pushUnit(u);
      const result = phase === 'done' ? out : safeOut();
      // say 闭合后的 delta、被扣下的半截代理对 → 与上次输出相同，不重复
      if (result === lastEmit) return '';
      lastEmit = result;
      return result;
    },

    /**
     * 流结束时的最终文本（不完整输入按已有内容尽力输出）
     * @returns {string}
     */
    end() {
      return out;
    },
  };
}
