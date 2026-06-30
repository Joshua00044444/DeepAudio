/**
 * TTS 语音合成 — 多引擎后端
 *
 * 1. Google Translate TTS（免费 HTTP，跨平台）
 * 2. Windows SAPI（内置离线，英文兜底）
 *
 * 对应需求：VOC-001, VOC-002
 */

import { execSync } from 'node:child_process';
import { platform } from 'node:os';
import { writeFileSync, unlinkSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import https from 'node:https';
import logger from '../../layer2-local-brain/logger.js';

// ---------------------------------------------------------------------------
// Backend 1: Google Translate TTS (free, no key, good Chinese)
// ---------------------------------------------------------------------------

const GOOGLE_TTS_HOST = 'translate.google.com';

async function synthesizeGoogle(text, lang = 'zh-CN') {
  // Google Translate TTS — simple GET with query params
  const encoded = encodeURIComponent(text);
  const path = `/translate_tts?ie=UTF-8&client=tw-ob&tl=${lang}&q=${encoded}`;

  return new Promise((resolve, reject) => {
    const req = https.request({
      hostname: GOOGLE_TTS_HOST,
      path,
      method: 'GET',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        'Accept': '*/*',
        'Referer': 'https://translate.google.com/',
      },
      timeout: 30000,
    }, (res) => {
      // Google may redirect
      if (res.statusCode === 301 || res.statusCode === 302) {
        const loc = res.headers.location;
        if (loc) {
          https.get(loc, { timeout: 15000 }, (r2) => {
            const chunks = [];
            r2.on('data', c => chunks.push(c));
            r2.on('end', () => {
              const buf = Buffer.concat(chunks);
              buf.length > 500 ? resolve(buf) : reject(new Error(`Small: ${buf.length}b`));
            });
          }).on('error', reject);
          return;
        }
      }
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        buf.length > 500 ? resolve(buf) : reject(new Error(`Small: ${buf.length}b`));
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Timeout')); });
    req.end();
  });
}

// ---------------------------------------------------------------------------
// Backend 2: Windows SAPI (offline, English-only on this machine)
// ---------------------------------------------------------------------------

async function synthesizeSAPI(text) {
  const tmpPs1 = join(tmpdir(), `deepaudio_tts_${Date.now()}.ps1`);
  const tmpWav = tmpPs1.replace('.ps1', '.wav');

  const safe = text.replace(/`/g, '``').replace(/"/g, '`"').replace(/\$/g, '`$');
  const ps1Content = `
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.SetOutputToWaveFile("${tmpWav.replace(/\\/g, '\\\\')}")
$s.Speak("${safe}")
$s.Dispose()
`;

  try {
    writeFileSync(tmpPs1, ps1Content, 'utf-8');
    execSync(`powershell -NoProfile -ExecutionPolicy Bypass -File "${tmpPs1}"`, {
      timeout: 30000, stdio: 'ignore', windowsHide: true,
    });
    const buf = readFileSync(tmpWav);
    try { unlinkSync(tmpPs1); unlinkSync(tmpWav); } catch {}
    return buf.length > 100 ? buf : null;
  } catch {
    try { unlinkSync(tmpPs1); unlinkSync(tmpWav); } catch {}
    return null;
  }
}

// ---------------------------------------------------------------------------
// Public
// ---------------------------------------------------------------------------

/**
 * 合成语音，返回音频 Buffer（mp3 或 wav）
 *
 * @param {string} text
 * @param {string} [voice] - 保留参数，用于未来音色选择
 * @returns {Promise<Buffer>}
 */
export async function synthesize(text, voice) {
  if (!text?.trim()) throw new Error('Empty TTS text');

  // 1) Google Translate TTS (free, good Chinese)
  try {
    logger.debug('TTS: Google...');
    const buf = await synthesizeGoogle(text);
    logger.debug(`TTS: Google OK (${buf.length} bytes)`);
    return buf;
  } catch (e) {
    logger.warn('TTS: Google failed', { error: e.message });
  }

  // 2) Windows SAPI (offline, English-only on most machines)
  if (platform() === 'win32') {
    try {
      const buf = await synthesizeSAPI(text);
      if (buf && buf.length > 500) {
        logger.debug(`TTS: SAPI OK (${buf.length} bytes)`);
        return buf;
      }
    } catch (e) {
      logger.warn('TTS: SAPI failed', { error: e.message });
    }
  }

  throw new Error('All TTS engines failed');
}
