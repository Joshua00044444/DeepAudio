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

const DEFAULT_MODEL = 'deepseek-v4-pro';
const DEFAULT_BASE_URL = 'https://api.deepseek.com/v1';
const MAX_RETRIES = 3;
const RETRY_BACKOFF_MS = [1000, 4000, 16000];
const TIMEOUT_MS = 30_000;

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
// Health check (lightweight)
// ---------------------------------------------------------------------------

/**
 * 轻量连通性检查——不消耗 token
 */
export async function healthCheck() {
  const { apiKey } = loadSecrets();
  if (!apiKey || apiKey === 'sk-placeholder' || apiKey.startsWith('sk-your-')) {
    logger.warn('healthCheck: API key not configured');
    return false;
  }

  try {
    const client = getClient();
    // 发 ping 探测（max_tokens=1 只计 1 token）
    await client.chat.completions.create({
      model: loadSecrets().model,
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 1,
      temperature: 0,
    });
    return true;
  } catch (err) {
    const status = err.status || err.code;
    if (status === 401 || status === 403) {
      logger.error('healthCheck: API key invalid or unauthorized');
    } else {
      logger.warn(`healthCheck: API unreachable (${status || err.message})`);
    }
    return false;
  }
}

// ---------------------------------------------------------------------------
// Chat (with retry)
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
      const response = await client.chat.completions.create(params);
      logger.debug('chat: success', {
        prompt_tokens: response.usage?.prompt_tokens,
        completion_tokens: response.usage?.completion_tokens,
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

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}
