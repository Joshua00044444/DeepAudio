/**
 * 实时天气获取
 *
 * 对应需求：VOC-004
 */

import logger from '../../layer2-local-brain/logger.js';

/**
 * @typedef {Object} WeatherData
 * @property {string} city - 城市名
 * @property {string} weather - 天气描述（晴/多云/雨...）
 * @property {number} temperature - 当前温度 (℃)
 * @property {number} humidity - 湿度 (%)
 * @property {number} windSpeed - 风速 (km/h)
 */

/**
 * 获取当前城市天气
 * @param {string} [city='auto'] - 城市名，默认自动检测
 * @returns {Promise<WeatherData>}
 */
export async function getCurrentWeather(city = 'auto') {
  // TODO: 接入和风天气 / OpenWeather API
  // const apiKey = process.env.WEATHER_API_KEY;
  // 若 city='auto'，先通过 IP 定位获取城市

  logger.warn('getCurrentWeather: not implemented (stub)', { city });
  return {
    city: '北京',
    weather: '晴',
    temperature: 25,
    humidity: 45,
    windSpeed: 12,
  };
}
