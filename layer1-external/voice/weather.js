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
/**
 * 获取当前城市天气（★ v3.8.3: 内存缓存 + 非阻塞快速返回，避免阻塞 AI 推荐）
 *
 * - 默认优先返回缓存（30 分钟有效）；缓存缺失时返回兜底值并后台刷新
 * - wait: true 时等待网络（供 /api/weather 主动查询），带短超时
 * @param {string} [city='auto']
 * @param {{ wait?: boolean, force?: boolean, timeoutMs?: number }} [opts]
 * @returns {Promise<WeatherData>}
 */
const WEATHER_TTL_MS = 30 * 60 * 1000;
let _weatherCache = null;
let _weatherFetchedAt = 0;
let _weatherInflight = null;

export function getWeatherSnapshot() {
  return _weatherCache || getFallbackWeather();
}

export function refreshWeatherInBackground(city = 'auto', timeoutMs = 5000) {
  if (_weatherInflight) return _weatherInflight;
  _weatherInflight = fetchWeather(city, timeoutMs)
    .then((data) => {
      _weatherCache = data;
      _weatherFetchedAt = Date.now();
      logger.debug(`weather: refreshed ${data.city} ${data.weather} ${data.temperature}°C`);
      return data;
    })
    .catch((e) => {
      logger.debug('weather: background refresh failed', { error: e.message });
      return null;
    })
    .finally(() => { _weatherInflight = null; });
  return _weatherInflight;
}

export async function getCurrentWeather(city = 'auto', opts = {}) {
  const { wait = true, force = false, timeoutMs = 3000 } = opts;
  const fresh = _weatherCache && (Date.now() - _weatherFetchedAt) < WEATHER_TTL_MS;

  // 非阻塞模式（AI 推荐上下文）：有缓存直接用；过期则后台刷新，当前先用缓存/兜底
  if (!wait) {
    if (!fresh) refreshWeatherInBackground(city);
    return _weatherCache || getFallbackWeather();
  }

  if (fresh && !force) return _weatherCache;

  try {
    const weatherData = await fetchWeather(city, timeoutMs);
    _weatherCache = weatherData;
    _weatherFetchedAt = Date.now();
    logger.debug(`getCurrentWeather: ${weatherData.city} ${weatherData.weather} ${weatherData.temperature}°C`);
    return weatherData;
  } catch (e) {
    logger.warn('getCurrentWeather: API failed, using fallback', { error: e.message });
    return _weatherCache || getFallbackWeather();
  }
}

function fetchWeather(city, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const url = `https://wttr.in/${encodeURIComponent(city)}?format=j1`;
    let settled = false;
    const finish = (fn, arg) => { if (!settled) { settled = true; fn(arg); } };
    const req = https.get(url, { timeout: timeoutMs }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const parsed = JSON.parse(data);
          const current = parsed.current_condition?.[0];
          const location = parsed.nearest_area?.[0];

          finish(resolve, {
            city: location?.areaName?.[0]?.value || location?.region?.[0]?.value || '本地',
            weather: current?.weatherDesc?.[0]?.value || '未知',
            temperature: parseInt(current?.temp_C || '22'),
            humidity: parseInt(current?.humidity || '50'),
            windSpeed: parseInt(current?.windspeedKmph || '10'),
            feelsLike: parseInt(current?.FeelsLikeC || current?.temp_C || '22'),
          });
        } catch (parseErr) {
          finish(reject, new Error(`Failed to parse weather data: ${parseErr.message}`));
        }
      });
    });
    const timer = setTimeout(() => {
      try { req.destroy(); } catch { /* ignore */ }
      finish(reject, new Error('Weather request timeout'));
    }, timeoutMs);
    if (timer.unref) timer.unref();
    req.on('error', (e) => { clearTimeout(timer); finish(reject, e); });
    req.on('timeout', function () {
      clearTimeout(timer);
      try { this.destroy(); } catch { /* ignore */ }
      finish(reject, new Error('Weather request timeout'));
    });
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
