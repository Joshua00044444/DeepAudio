/**
 * 实时位置与天气获取
 *
 * v3.12.x:
 * - 定位：ip-api（中文城市 + 经纬度）→ ipwho.is 兜底；并联 myip.ipip.net 获取更友好的省市名
 * - 天气：Open-Meteo（免费、无需 Key、无经纬度 API 限制），WMO weather_code 转中文描述
 * - 兜底：wttr.in（旧数据源）；全部失败返回 available:false，不再伪造 22°C
 * - 保留 v3.8.3 内存缓存（30 分钟）+ 非阻塞后台刷新语义
 *
 * 对应需求：VOC-004
 */

import logger from '../../layer2-local-brain/logger.js';

/**
 * @typedef {Object} WeatherData
 * @property {string} city - 城市名（如 江苏 南京）
 * @property {string} weather - 天气描述（晴/多云/小雨...）
 * @property {number|null} temperature - 当前温度 (℃)
 * @property {number|null} humidity - 湿度 (%)
 * @property {number|null} windSpeed - 风速 (km/h)
 * @property {number|null} feelsLike - 体感温度 (℃)
 * @property {boolean} available - 数据是否可用（false 表示兜底占位）
 */

const WEATHER_TTL_MS = 30 * 60 * 1000;
const GEO_TTL_MS = 6 * 60 * 60 * 1000;

let _weatherCache = null;
let _weatherFetchedAt = 0;
let _weatherInflight = null;

let _geoCache = null;
let _geoFetchedAt = 0;

const FETCH_HEADERS = { 'User-Agent': 'DeepAudio/3.12 (+https://github.com/Joshua00044444/DeepAudio)' };

/**
 * WMO weather_code → 中文天气描述
 * @param {number|null|undefined} code
 * @returns {string}
 */
export function weatherCodeToZh(code) {
  const c = Number(code);
  if (!Number.isFinite(c)) return '未知';
  const exact = {
    0: '晴', 1: '晴间多云', 2: '多云', 3: '阴',
    45: '雾', 48: '雾凇',
    51: '小毛毛雨', 53: '毛毛雨', 55: '大毛毛雨', 56: '冻毛毛雨', 57: '冻毛毛雨',
    61: '小雨', 63: '中雨', 65: '大雨', 66: '冻雨', 67: '冻雨',
    71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒',
    80: '小阵雨', 81: '阵雨', 82: '强阵雨', 85: '小阵雪', 86: '大阵雪',
    95: '雷阵雨', 96: '雷阵雨伴冰雹', 99: '强雷阵雨伴冰雹',
  };
  if (exact[c]) return exact[c];
  if (c >= 51 && c <= 57) return '毛毛雨';
  if (c >= 61 && c <= 67) return '雨';
  if (c >= 71 && c <= 77) return '雪';
  if (c >= 80 && c <= 82) return '阵雨';
  if (c >= 95) return '雷阵雨';
  return '晴';
}

/**
 * 判断天气数据是否可展示（避免把兜底占位塞进播报/上下文）
 * @param {WeatherData|null|undefined} w
 */
export function isWeatherUsable(w) {
  if (!w || w.available === false) return false;
  if (!w.city || !w.weather || w.weather === '未知') return false;
  if (w.temperature === null || w.temperature === undefined || w.temperature === '') return false;
  return Number.isFinite(Number(w.temperature));
}

/** 兜底占位：不再硬编码 22°C */
function getFallbackWeather() {
  return {
    city: '本地',
    weather: '天气暂不可用',
    temperature: null,
    humidity: null,
    windSpeed: null,
    feelsLike: null,
    available: false,
  };
}

async function fetchText(url, timeoutMs = 3500) {
  const res = await fetch(url, {
    headers: FETCH_HEADERS,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function fetchJson(url, timeoutMs = 3500) {
  const text = await fetchText(url, timeoutMs);
  return JSON.parse(text);
}

function trimCity(region, city) {
  const r = String(region || '').trim();
  const c = String(city || '').trim();
  if (r && c) return r === c || c.includes(r) ? c : `${r} ${c}`;
  return c || r;
}

/** ip-api（HTTP 免费端点）：中文城市名 + 经纬度 */
async function locateViaIpApi(timeoutMs) {
  const data = await fetchJson(
    'http://ip-api.com/json/?lang=zh-CN&fields=status,message,country,regionName,city,lat,lon,timezone',
    timeoutMs,
  );
  if (data.status !== 'success') throw new Error(data.message || 'ip-api failed');
  const lat = Number(data.lat);
  const lon = Number(data.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('ip-api missing coordinates');
  return {
    lat,
    lon,
    city: trimCity(data.regionName, data.city),
    region: data.regionName || '',
    cityOnly: data.city || '',
    country: data.country || '',
  };
}

/** ipwho.is 兜底：HTTPS + 经纬度 */
async function locateViaIpWho(timeoutMs) {
  const data = await fetchJson('https://ipwho.is/', timeoutMs);
  if (!data.success) throw new Error('ipwho.is failed');
  const lat = Number(data.latitude);
  const lon = Number(data.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) throw new Error('ipwho.is missing coordinates');
  return {
    lat,
    lon,
    city: trimCity(data.region, data.city),
    region: data.region || '',
    cityOnly: data.city || '',
    country: data.country || '',
  };
}

/** myip.ipip.net（国内快速 HTTPS）：仅用于把城市名修正为更熟悉的「省 市」 */
async function locateNameViaIpip(timeoutMs) {
  const text = await fetchText('https://myip.ipip.net/', timeoutMs);
  const m = text.match(/来自于：\s*([^\s]+)\s+([^\s]+)\s+([^\s]+)/);
  if (!m) throw new Error('ipip parse failed');
  const [, country, province, city] = m;
  return {
    city: trimCity(province, city),
    region: province,
    cityOnly: city,
    country,
  };
}

/** Open-Meteo 地理编码（仅在只有城市名、没有经纬度时使用） */
async function geocodeCity(name, timeoutMs) {
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=1&language=zh&format=json`;
  const data = await fetchJson(url, timeoutMs);
  const hit = data.results?.[0];
  if (!hit) throw new Error('geocode failed');
  return {
    lat: Number(hit.latitude),
    lon: Number(hit.longitude),
    city: trimCity(hit.admin1 || '', hit.name || name),
    region: hit.admin1 || '',
    cityOnly: hit.name || name,
    country: hit.country || '',
  };
}

/**
 * 解析当前位置（带 6 小时缓存）
 * @returns {Promise<{lat:number, lon:number, city:string}>}
 */
async function resolveLocation(timeoutMs = 3500) {
  if (_geoCache && Date.now() - _geoFetchedAt < GEO_TTL_MS) return _geoCache;

  const [ipApiRes, ipipRes] = await Promise.allSettled([
    locateViaIpApi(timeoutMs),
    locateNameViaIpip(timeoutMs),
  ]);

  let geo = null;
  if (ipApiRes.status === 'fulfilled') {
    geo = ipApiRes.value;
  } else {
    logger.debug('weather: ip-api location failed', { error: ipApiRes.reason?.message });
    try {
      geo = await locateViaIpWho(timeoutMs);
    } catch (e) {
      logger.debug('weather: ipwho.is location failed', { error: e.message });
    }
  }

  // 国内 ipip 返回的「省 市」比区县名更符合用户认知（如 江苏 南京 优于 江苏 东山）
  if (ipipRes.status === 'fulfilled' && ipipRes.value?.city) {
    if (geo) {
      geo = { ...geo, city: ipipRes.value.city };
    } else {
      try {
        const g = await geocodeCity(ipipRes.value.cityOnly || ipipRes.value.city, timeoutMs);
        geo = { ...g, city: ipipRes.value.city };
      } catch { /* ignore */ }
    }
  }

  if (!geo) throw new Error('无法获取当前位置（定位服务不可用）');
  _geoCache = geo;
  _geoFetchedAt = Date.now();
  return geo;
}

/** Open-Meteo 当前天气 */
async function fetchOpenMeteo(geo, timeoutMs = 3500) {
  const params = new URLSearchParams({
    latitude: String(geo.lat),
    longitude: String(geo.lon),
    current: 'temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m',
    timezone: 'auto',
  });
  const data = await fetchJson(`https://api.open-meteo.com/v1/forecast?${params}`, timeoutMs);
  const cur = data.current;
  if (!cur || cur.temperature_2m == null) throw new Error('open-meteo empty current');
  const temperature = Number(cur.temperature_2m);
  return {
    city: geo.city || '本地',
    weather: weatherCodeToZh(cur.weather_code),
    temperature: Number.isFinite(temperature) ? Math.round(temperature) : null,
    humidity: Number.isFinite(Number(cur.relative_humidity_2m)) ? Math.round(Number(cur.relative_humidity_2m)) : null,
    windSpeed: Number.isFinite(Number(cur.wind_speed_10m)) ? Math.round(Number(cur.wind_speed_10m)) : null,
    feelsLike: Number.isFinite(Number(cur.apparent_temperature)) ? Math.round(Number(cur.apparent_temperature)) : null,
    available: true,
    source: 'open-meteo',
    lat: geo.lat,
    lon: geo.lon,
    updatedAt: Date.now(),
  };
}

/** wttr.in 兜底（旧数据源，网络可达时使用） */
async function fetchWttr(city, timeoutMs = 3500) {
  const target = city && city !== 'auto' ? city : 'auto';
  const data = await fetchJson(`https://wttr.in/${encodeURIComponent(target)}?format=j1`, timeoutMs);
  const current = data.current_condition?.[0];
  const location = data.nearest_area?.[0];
  if (!current) throw new Error('wttr empty current');
  const temperature = parseInt(current.temp_C, 10);
  return {
    city: location?.areaName?.[0]?.value || location?.region?.[0]?.value || '本地',
    weather: current?.weatherDesc?.[0]?.value || '未知',
    temperature: Number.isFinite(temperature) ? temperature : null,
    humidity: parseInt(current.humidity || '', 10) || null,
    windSpeed: parseInt(current.windspeedKmph || '', 10) || null,
    feelsLike: parseInt(current.FeelsLikeC || current.temp_C || '', 10) || null,
    available: Number.isFinite(temperature),
    source: 'wttr.in',
    updatedAt: Date.now(),
  };
}

async function fetchWeather(city, timeoutMs = 3500) {
  // 显式城市名：先地理编码再取天气（当前调用方均传 auto，保留扩展能力）
  if (city && city !== 'auto') {
    let geo = null;
    try { geo = await geocodeCity(city, timeoutMs); } catch { /* ignore */ }
    if (geo) {
      try { return await fetchOpenMeteo(geo, timeoutMs); } catch (e) {
        logger.debug('weather: open-meteo failed, trying wttr', { error: e.message });
      }
    }
    return await fetchWttr(city, timeoutMs);
  }

  let geo = null;
  let geoError = null;
  try {
    geo = await resolveLocation(timeoutMs);
  } catch (e) {
    geoError = e;
    logger.debug('weather: location failed, trying wttr auto', { error: e.message });
  }
  if (geo) {
    try {
      return await fetchOpenMeteo(geo, timeoutMs);
    } catch (e) {
      logger.debug('weather: open-meteo failed, trying wttr auto', { error: e.message });
    }
  }
  try {
    return await fetchWttr('auto', timeoutMs);
  } catch (e) {
    throw geoError || e;
  }
}

export function refreshWeatherInBackground(city = 'auto', timeoutMs = 5000) {
  if (_weatherInflight) return _weatherInflight;
  _weatherInflight = fetchWeather(city, timeoutMs)
    .then((data) => {
      if (isWeatherUsable(data)) {
        _weatherCache = data;
        _weatherFetchedAt = Date.now();
      }
      logger.debug(`weather: refreshed ${data.city} ${data.weather} ${data.temperature ?? '--'}°C (${data.source || 'unknown'})`);
      return data;
    })
    .catch((e) => {
      logger.debug('weather: background refresh failed', { error: e.message });
      return null;
    })
    .finally(() => { _weatherInflight = null; });
  return _weatherInflight;
}

/**
 * 获取当前城市天气（★ v3.8.3 内存缓存 + 非阻塞快速返回，避免阻塞 AI 推荐）
 *
 * - 默认优先返回缓存（30 分钟有效）；缓存缺失时返回兜底值并后台刷新
 * - wait: true 时等待网络（供 /api/weather 主动查询），带短超时
 * @param {string} [city='auto']
 * @param {{ wait?: boolean, force?: boolean, timeoutMs?: number }} [opts]
 * @returns {Promise<WeatherData>}
 */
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
    if (isWeatherUsable(weatherData)) {
      _weatherCache = weatherData;
      _weatherFetchedAt = Date.now();
    }
    logger.debug(`getCurrentWeather: ${weatherData.city} ${weatherData.weather} ${weatherData.temperature ?? '--'}°C (${weatherData.source || 'unknown'})`);
    return weatherData;
  } catch (e) {
    logger.warn('getCurrentWeather: API failed, using fallback', { error: e.message });
    return _weatherCache || getFallbackWeather();
  }
}
