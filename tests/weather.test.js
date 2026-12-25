import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

vi.mock('../layer2-local-brain/logger.js', () => ({
  default: { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

const jsonResponse = (obj) => ({
  ok: true, status: 200,
  text: async () => JSON.stringify(obj),
});
const textResponse = (text) => ({
  ok: true, status: 200,
  text: async () => text,
});

async function freshWeather() {
  vi.resetModules();
  return import('../layer1-external/voice/weather.js');
}

describe('weather（定位 + 实时天气工具函数）', () => {
  const origFetch = globalThis.fetch;
  beforeEach(() => { globalThis.fetch = origFetch; });
  afterEach(() => { globalThis.fetch = origFetch; vi.restoreAllMocks(); });

  it('weatherCodeToZh 覆盖晴/多云/雨/雪/雷阵雨与未知', async () => {
    const { weatherCodeToZh } = await freshWeather();
    expect(weatherCodeToZh(0)).toBe('晴');
    expect(weatherCodeToZh(1)).toBe('晴间多云');
    expect(weatherCodeToZh(2)).toBe('多云');
    expect(weatherCodeToZh(45)).toBe('雾');
    expect(weatherCodeToZh(61)).toBe('小雨');
    expect(weatherCodeToZh(73)).toBe('中雪');
    expect(weatherCodeToZh(95)).toBe('雷阵雨');
    expect(weatherCodeToZh(undefined)).toBe('未知');
  });

  it('isWeatherUsable 拒绝兜底/未知/缺温度数据，接受真实天气', async () => {
    const { isWeatherUsable } = await freshWeather();
    expect(isWeatherUsable({ city: '江苏 南京', weather: '晴', temperature: 7, available: true })).toBe(true);
    expect(isWeatherUsable({ city: '本地', weather: '天气暂不可用', temperature: null, available: false })).toBe(false);
    expect(isWeatherUsable({ city: '本地', weather: '未知', temperature: 22 })).toBe(false);
    expect(isWeatherUsable({ city: '', weather: '晴', temperature: 7 })).toBe(false);
    expect(isWeatherUsable({ city: '南京', weather: '晴', temperature: null })).toBe(false);
    expect(isWeatherUsable(null)).toBe(false);
  });

  it('多源定位 + Open-Meteo 成功返回真实城市/天气/温度/体感', async () => {
    const { getCurrentWeather, isWeatherUsable } = await freshWeather();
    const fetchMock = vi.fn(async (url) => {
      const u = String(url);
      if (u.includes('ip-api.com')) {
        return jsonResponse({ status: 'success', regionName: '江苏', city: '东山', lat: 31.9557, lon: 118.833 });
      }
      if (u.includes('myip.ipip.net')) {
        return textResponse('当前 IP：183.207.4.28  来自于：中国 江苏 南京  移动\n');
      }
      if (u.includes('api.open-meteo.com/v1/forecast')) {
        return jsonResponse({
          current: {
            temperature_2m: 7.2, relative_humidity_2m: 37, apparent_temperature: 1.3,
            weather_code: 0, wind_speed_10m: 18.3,
          },
        });
      }
      throw new Error('unexpected fetch: ' + u);
    });
    globalThis.fetch = fetchMock;

    const w = await getCurrentWeather('auto', { wait: true, force: true, timeoutMs: 1200 });
    expect(w.city).toBe('江苏 南京'); // ipip 将区县名修正为省 市
    expect(w.weather).toBe('晴');
    expect(w.temperature).toBe(7);
    expect(w.humidity).toBe(37);
    expect(w.windSpeed).toBe(18);
    expect(w.feelsLike).toBe(1);
    expect(w.available).toBe(true);
    expect(w.source).toBe('open-meteo');
    expect(isWeatherUsable(w)).toBe(true);

    // 30 分钟缓存生效：第二次非 force 调用不再发请求
    const callsAfterFirst = fetchMock.mock.calls.length;
    const cached = await getCurrentWeather('auto', { wait: true, timeoutMs: 1200 });
    expect(cached.city).toBe('江苏 南京');
    expect(fetchMock.mock.calls.length).toBe(callsAfterFirst);
  });

  it('全部数据源失败时返回 available:false，绝不伪造 22°C', async () => {
    const { getCurrentWeather, isWeatherUsable } = await freshWeather();
    globalThis.fetch = vi.fn(async () => { throw new Error('offline'); });

    const w = await getCurrentWeather('auto', { wait: true, force: true, timeoutMs: 300 });
    expect(w.available).toBe(false);
    expect(w.temperature).toBeNull();
    expect(w.weather).toBe('天气暂不可用');
    expect(w.temperature).not.toBe(22);
    expect(isWeatherUsable(w)).toBe(false);
  });

  it('定位成功但天气接口全部失败时也走安全兜底（不返回半成品温度）', async () => {
    const { getCurrentWeather } = await freshWeather();
    globalThis.fetch = vi.fn(async (url) => {
      const u = String(url);
      if (u.includes('ip-api.com')) {
        return jsonResponse({ status: 'success', regionName: '江苏', city: '南京', lat: 32.06, lon: 118.8 });
      }
      if (u.includes('myip.ipip.net')) {
        return textResponse('当前 IP：1.2.3.4  来自于：中国 江苏 南京  移动\n');
      }
      throw new Error('weather offline');
    });

    const w = await getCurrentWeather('auto', { wait: true, force: true, timeoutMs: 300 });
    expect(w.available).toBe(false);
    expect(w.temperature).toBeNull();
    expect(w.weather).toBe('天气暂不可用');
  });
});
