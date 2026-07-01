/**
 * 实时天气获取
 *
 * v3.1: 使用 wttr.in（免费，无需 API Key）
 * 对应需求：VOC-004
 */

import logger from '../../layer2-local-brain/logger.js';
import https from 'node:https';

/**
 * @typedef {Object} WeatherData
 * @property {string} city - 城市名
 * @property {string} weather - 天气描述（晴/多云/雨...）
 * @property {number} temperature - 当前温度 (℃)
 * @property {number} humidity - 湿度 (%)
 * @property {number} windSpeed - 风速 (km/h)
 * @property {number} feelsLike - 体感温度 (℃)
 */

/**
 * 获取当前城市天气
 * @param {string} [city='auto'] - 城市名，默认自动检测
 * @returns {Promise<WeatherData>}
 */
export async function getCurrentWeather(city = 'auto') {
  try {
    const weatherData = await fetchWeather(city);
    logger.debug(`getCurrentWeather: ${weatherData.city} ${weatherData.weather} ${weatherData.temperature}°C`);
    return weatherData;
  } catch (e) {
    logger.warn('getCurrentWeather: API failed, using fallback', { error: e.message });
    return getFallbackWeather();
  }
}

function fetchWeather(city) {
  return new Promise((resolve, reject) => {
    const url = `https://wttr.in/${encodeURIComponent(city)}?format=j1`;

    https.get(url, { timeout: 8000 }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          const current = parsed.current_condition?.[0];
          const location = parsed.nearest_area?.[0];

          resolve({
            city: location?.areaName?.[0]?.value || location?.region?.[0]?.value || '本地',
            weather: current?.weatherDesc?.[0]?.value || '未知',
            temperature: parseInt(current?.temp_C || '22'),
            humidity: parseInt(current?.humidity || '50'),
            windSpeed: parseInt(current?.windspeedKmph || '10'),
            feelsLike: parseInt(current?.FeelsLikeC || current?.temp_C || '22'),
          });
        } catch (parseErr) {
          reject(new Error(`Failed to parse weather data: ${parseErr.message}`));
        }
      });
    }).on('error', reject)
      .on('timeout', function() { this.destroy(); reject(new Error('Weather request timeout')); });
  });
}

function getFallbackWeather() {
  return {
    city: '本地',
    weather: '未知',
    temperature: 22,
    humidity: 50,
    windSpeed: 10,
    feelsLike: 22,
  };
}
