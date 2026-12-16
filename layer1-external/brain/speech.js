/**
 * DeepSeek Speech API — 语音识别（ASR）+ 语音合成（TTS）
 *
 * ASR: POST {baseURL}/tools/asr  multipart/form-data, file = 16-bit PCM WAV / Ogg Opus
 *      → { request_id, text, duration_ms }（限制：≤ 8 MiB，≤ 120 秒）
 * TTS: POST {baseURL}/tools/tts  JSON { text, voice_id, format, filter_markdown }
 *      → audio/wav 音频流
 *
 * API Key 统一从 config/secrets.json 读取，不落前端。
 */

import logger from '../../layer2-local-brain/logger.js';
import { getSecrets } from './client.js';

const DEFAULT_BASE_URL = 'https://api.deepseek.com/v1';
const TIMEOUT_MS = 120_000;
const MAX_ASR_BYTES = 8 * 1024 * 1024;

function toolsUrl(path) {
  const { baseURL } = getSecrets();
  let base = (baseURL || DEFAULT_BASE_URL).replace(/\/+$/, '');
  if (!/\/v\d+$/.test(base)) base += '/v1';
  return `${base}/tools/${path}`;
}

function requireApiKey() {
  const { apiKey } = getSecrets();
  if (!apiKey || apiKey === 'sk-placeholder' || apiKey.startsWith('sk-your-')) {
    throw new Error('未配置 DEEPSEEK_API_KEY');
  }
  return apiKey;
}

async function readError(res) {
  const raw = await res.text().catch(() => '');
  try {
    const j = JSON.parse(raw);
    return j.error?.message || j.message || j.detail || raw;
  } catch {
    return raw;
  }
}

/**
 * 语音识别：把音频 Buffer 转成文本
 * @param {Buffer} audioBuffer - 16-bit PCM WAV 或 Ogg Opus
 * @param {string} [filename='speech.wav']
 * @param {string} [mimeType='audio/wav']
 * @returns {Promise<{text: string, durationMs: number, requestId: string}>}
 */
export async function recognizeSpeech(audioBuffer, filename = 'speech.wav', mimeType = 'audio/wav') {
  const apiKey = requireApiKey();
  if (!audioBuffer || audioBuffer.length === 0) throw new Error('音频数据为空');
  if (audioBuffer.length > MAX_ASR_BYTES) throw new Error('音频文件超过 8 MiB 限制');

  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(audioBuffer)], { type: mimeType }), filename);

  const res = await fetch(toolsUrl('asr'), {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!res.ok) {
    const msg = await readError(res);
    throw new Error(`DeepSeek ASR 失败 (${res.status}): ${String(msg).slice(0, 200)}`);
  }

  const data = await res.json();
  const text = String(data?.text || '').trim();
  const durationMs = Number(data?.duration_ms || 0);
  logger.info(`ASR: ✓ ${text.length} chars (${durationMs}ms audio)`);
  return { text, durationMs, requestId: data?.request_id || '' };
}

/**
 * 语音合成：把文本合成为 WAV 音频
 * @param {string} text
 * @param {'stella'|'tide'} [voiceId='stella']
 * @returns {Promise<{buffer: Buffer, contentType: string}>}
 */
export async function synthesizeSpeech(text, voiceId = process.env.DEEPSEEK_TTS_VOICE || 'stella') {
  const apiKey = requireApiKey();
  const clean = String(text || '').trim();
  if (!clean) throw new Error('朗读文本为空');
  if (clean.length > 10000) throw new Error('朗读文本超过 10000 字上限');

  const res = await fetch(toolsUrl('tts'), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      text: clean,
      voice_id: voiceId === 'tide' ? 'tide' : 'stella',
      format: 'wav',
      filter_markdown: true,
    }),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });

  if (!res.ok) {
    const msg = await readError(res);
    throw new Error(`DeepSeek TTS 失败 (${res.status}): ${String(msg).slice(0, 200)}`);
  }

  const buffer = Buffer.from(await res.arrayBuffer());
  if (buffer.length < 100) throw new Error('DeepSeek TTS 返回音频为空');
  const contentType = res.headers.get('content-type') || 'audio/wav';
  logger.info(`TTS: ✓ synthesized ${clean.length} chars (${buffer.length} bytes)`);
  return { buffer, contentType };
}
