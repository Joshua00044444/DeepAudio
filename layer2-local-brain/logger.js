/**
 * DeepAudio 日志系统
 * 基于 pino，自动 redact 敏感字段
 */

import pino from 'pino';
import { existsSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const logsDir = join(__dirname, '..', 'logs');

// 确保日志目录存在
if (!existsSync(logsDir)) {
  mkdirSync(logsDir, { recursive: true });
}

const isDev = process.env.NODE_ENV !== 'production';

/**
 * 敏感字段 redact 规则
 * 日志中自动替换 API Key / cookie / 手机号 / 邮箱 / 密码
 */
const redact = {
  paths: [
    'DEEPSEEK_API_KEY',
    'apiKey',
    'api_key',
    'authorization',
    'cookie',
    'password',
    'phone',
    'mobile',
    'email',
  ],
  censor: '[REDACTED]',
};

const logger = pino({
  level: process.env.LOG_LEVEL || (isDev ? 'debug' : 'info'),
  redact,
  transport: isDev
    ? {
        target: 'pino-pretty',
        options: {
          colorize: true,
          translateTime: 'HH:MM:ss',
          ignore: 'pid,hostname',
        },
      }
    : undefined,
});

export default logger;
