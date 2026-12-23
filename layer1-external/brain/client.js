/**
 * DeepSeek API HTTP 桥接
 *
 * 基于 openai SDK（OpenAI 兼容协议），封装重试/降级逻辑。
 * 对应需求：BRN-001, BRN-002, BRN-003
 */

import OpenAI from 'openai';
import logger from '../../layer2-local-brain/logger.js';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const DEFAULT_MODEL = 'deepseek-flash'; // DeepSeek-V4.1-Flash-1214（secrets.json 可覆盖）
const DEFAULT_BASE_URL = 'https://api.deepseek.com/v1';
const MAX_RETRIES = 3;
const RETRY_BACKOFF_MS = [1000, 4000, 16000];
const TIMEOUT_MS = 30_000;
// ★ v3.11.0: 流式整体耗时随生成长度增长，请求级超时放宽（客户端默认 30s 会截断长生成）
// ★ v3.11.3: maxTokens 提升至 8192 后，长讲解生成可能超过 120s，进一步放宽
const STREAM_TIMEOUT_MS = 240_000;
const CHAT_TIMEOUT_MS = 120_000; // 整包模式：完整 JSON 需等全部生成完毕

// ---------------------------------------------------------------------------
// Cached secrets (read once)
// ---------------------------------------------------------------------------

/**
 * @typedef {{apiKey: string, baseURL: string, model: string}} Secrets
 */

/** @type {Secrets|null} */
let _secretsCache = null;

function loadSecrets() {
  if (_secretsCache) return _secretsCache;

  const paths = [
    join(__dirname, '..', '..', 'config', 'secrets.json'),
    join(__dirname, '..', '..', '..', 'config', 'secrets.json'),
  ];

  for (const p of paths) {
    if (existsSync(p)) {
      try {
        const raw = readFileSync(p, 'utf-8');
        const secrets = JSON.parse(raw);
        _secretsCache = {
          apiKey: secrets.DEEPSEEK_API_KEY || '',
          baseURL: secrets.DEEPSEEK_BASE_URL || DEFAULT_BASE_URL,
          model: secrets.DEEPSEEK_MODEL || DEFAULT_MODEL,
        };
        logger.debug('loadSecrets: loaded (cached)');
        return _secretsCache;
      } catch (e) {
        logger.error(`loadSecrets: failed to parse ${p}`, { error: e.message });
      }
    }
  }
  logger.warn('loadSecrets: no secrets.json found, using empty config');
  _secretsCache = { apiKey: '', baseURL: DEFAULT_BASE_URL, model: DEFAULT_MODEL };
  return _secretsCache;
}

/**
 * 读取 secrets.json 配置（供 ASR/TTS 等模块复用）
 */
export function getSecrets() {
  return loadSecrets();
}

/** @type {OpenAI|null} */
let _client = null;

export function getClient() {
  if (_client) return _client;
  const { apiKey, baseURL } = loadSecrets();
  _client = new OpenAI({
    apiKey: apiKey || 'sk-placeholder',
    baseURL,
    timeout: TIMEOUT_MS,
    maxRetries: 0,
  });
  return _client;
}

// ---------------------------------------------------------------------------
// Chat (with retry)
// （★ v3.4 移除 healthCheck 预检：每次浪费 1 token + 500ms，chat 内部已有重试）
// ---------------------------------------------------------------------------

/**
 * 调用 DeepSeek Chat Completions API（含自动重试）
 *
 * @param {Array<{role: string, content: string}>} messages
 * @param {{jsonMode?: boolean, temperature?: number, maxTokens?: number}} [opts]
 * @returns {Promise<Object>}
 */
export async function chat(messages, opts = {}) {
  const {
    jsonMode = true,
    temperature = 0.7,
    maxTokens = 4096,
    timeoutMs = CHAT_TIMEOUT_MS, // ★ v3.11.3: 整包长生成可传入更长超时
  } = opts;

  const { model } = loadSecrets();
  const client = getClient();

  const params = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: false,
  };
  if (jsonMode) params.response_format = { type: 'json_object' };

  let lastError = null;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    try {
      logger.debug(`chat: attempt ${attempt + 1}/${MAX_RETRIES + 1}`);
      const response = await client.chat.completions.create(params, { timeout: timeoutMs });
      logger.debug('chat: success', {
        prompt_tokens: response.usage?.prompt_tokens,
        completion_tokens: response.usage?.completion_tokens,
        finish_reason: response.choices?.[0]?.finish_reason,
      });
      return response;
    } catch (err) {
      lastError = err;
      const status = err.status || err.code;
      if (status === 401 || status === 400 || status === 403) {
        logger.error('chat: non-retryable error', { status, message: err.message });
        throw err;
      }
      if (attempt < MAX_RETRIES) {
        const delay = RETRY_BACKOFF_MS[attempt] || 16000;
        logger.warn(`chat: retry ${attempt + 1}/${MAX_RETRIES} after ${delay}ms`, {
          status, message: err.message,
        });
        await sleep(delay);
      }
    }
  }

  logger.error('chat: all retries exhausted', { message: lastError?.message });
  throw new Error(`DeepSeek API unavailable after ${MAX_RETRIES} retries: ${lastError?.message}`);
}

// ---------------------------------------------------------------------------
// Chat Stream（★ v3.11.0 流式输出）
// ---------------------------------------------------------------------------

/**
 * 流式调用 DeepSeek Chat Completions（stream: true）
 *
 * 只做传输：把原始 content delta 增量回调给调用方，并聚合返回完整 raw。
 * 重试/兜底由上层（deepseek.callLLM）编排：流式失败 → 回退整包 chat()。
 *
 * @param {Array<{role: string, content: string}>} messages
 * @param {{jsonMode?: boolean, temperature?: number, maxTokens?: number}} [opts]
 * @param {(delta: string) => void} [onRawDelta] - 每段原始 content 增量
 * @returns {Promise<string>} 完整原始 content
 */
export async function chatStream(messages, opts = {}, onRawDelta) {
  const {
    jsonMode = true,
    temperature = 0.7,
    maxTokens = 4096,
  } = opts;

  const { model } = loadSecrets();
  const client = getClient();

  const params = {
    model,
    messages,
    temperature,
    max_tokens: maxTokens,
    stream: true,
  };
  if (jsonMode) params.response_format = { type: 'json_object' };

  logger.debug('chatStream: opening stream...');
  const stream = await client.chat.completions.create(params, { timeout: STREAM_TIMEOUT_MS });

  let raw = '';
  let finishReason = '';
  for await (const chunk of stream) {
    const choice = chunk?.choices?.[0];
    const delta = choice?.delta?.content || '';
    if (delta) {
      raw += delta;
      if (onRawDelta) {
        try { onRawDelta(delta); } catch (e) { logger.warn('chatStream: onRawDelta error', { error: e.message }); }
      }
    }
    if (choice?.finish_reason) finishReason = choice.finish_reason;
  }

  if (!raw) throw new Error('DeepSeek stream returned empty content');
  // ★ v3.11.3: finish_reason=length 表示被 max_tokens 截断（parser 有截断修复安全网兜底）
  logger.debug(`chatStream: done (${raw.length} chars, finish_reason=${finishReason || 'unknown'})`);
  return raw;
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}
