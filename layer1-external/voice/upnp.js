/**
 * UPnP / DLNA 客厅功放投送（可选依赖）
 *
 * 对应需求：VOC-005
 */

import logger from '../../layer2-local-brain/logger.js';

let _upnpAvailable = false;

try {
  await import('node-upnp-client');
  _upnpAvailable = true;
} catch {
  _upnpAvailable = false;
  logger.debug('upnp: node-upnp-client not installed, module disabled');
}

/**
 * 搜索局域网内 UPnP/DLNA 设备
 * @returns {Promise<Array<{name: string, host: string, port: number}>>}
 */
export async function discoverDevices() {
  if (!_upnpAvailable) {
    logger.warn('discoverDevices: upnp client not available');
    return [];
  }

  // TODO: node-upnp-client 发现设备

  logger.warn('discoverDevices: not implemented (stub)');
  return [];
}

/**
 * 将音频投送到指定 UPnP 设备
 * @param {string} url - 音频文件 URL
 * @param {Object} device - 目标设备
 * @returns {Promise<boolean>}
 */
export async function play(url, device) {
  if (!_upnpAvailable) {
    logger.warn('play: upnp client not available');
    return false;
  }

  // TODO: UPnP AVTransport SetAVTransportURI

  logger.warn('play: not implemented (stub)', { url });
  return false;
}

/**
 * 停止 UPnP 播放
 */
export async function stop() {
  // TODO: UPnP Stop
  logger.warn('stop: not implemented (stub)');
}

/**
 * 设置音量
 * @param {number} volume - 0~100
 */
export async function setVolume(volume) {
  // TODO: UPnP SetVolume
  logger.warn('setVolume: not implemented (stub)', { volume });
}

export function isAvailable() {
  return _upnpAvailable;
}
