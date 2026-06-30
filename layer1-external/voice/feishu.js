/**
 * 飞书 Bot 双向消息（可选依赖）
 *
 * 对应需求：VOC-003
 */

import logger from '../../layer2-local-brain/logger.js';

let _feishuAvailable = false;

try {
  // 尝试加载飞书 SDK（optionalDependency）
  await import('@larksuiteoapi/node-sdk');
  _feishuAvailable = true;
} catch {
  _feishuAvailable = false;
  logger.debug('feishu: @larksuiteoapi/node-sdk not installed, module disabled');
}

/**
 * 发送消息到飞书群/用户
 * @param {string} content - 消息内容
 * @param {string} [target] - 目标（chat_id 或 user_id）
 * @returns {Promise<boolean>}
 */
export async function sendMessage(content, target) {
  if (!_feishuAvailable) {
    logger.warn('sendMessage: feishu SDK not available');
    return false;
  }

  // TODO: 飞书 SDK 发送消息
  // const client = new Client({ appId, appSecret });
  // await client.im.message.create({ ... });

  logger.warn('sendMessage: not implemented (stub)');
  return false;
}

/**
 * 监听飞书消息（回调模式）
 * @param {Function} handler - (msg) => void
 */
export function onMessage(handler) {
  if (!_feishuAvailable) {
    logger.warn('onMessage: feishu SDK not available');
    return;
  }

  // TODO: 注册飞书事件回调

  logger.warn('onMessage: not implemented (stub)');
}

/**
 * 检查飞书模块是否可用
 */
export function isAvailable() {
  return _feishuAvailable;
}
