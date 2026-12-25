import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { SCHEMA } from '../layer2-local-brain/state.js';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

describe('清理与文档校正守卫（v3.10.3）', () => {
  it('退役的 distiller 目录已删除', () => {
    expect(fs.existsSync(path.join(ROOT, 'layer1-external/distiller'))).toBe(false);
    expect(fs.existsSync(path.join(ROOT, 'tests/genre-map.test.js'))).toBe(false);
  });

  it('user-data.js 不再包含 fetchPlaylists / fetchHistory 死代码', () => {
    const src = read('layer1-external/ncm/user-data.js');
    expect(src).not.toMatch(/export\s+async\s+function\s+fetchPlaylists/);
    expect(src).not.toMatch(/export\s+async\s+function\s+fetchHistory/);
    expect(src).not.toMatch(/function\s+recordPlaylistSync/);
  });

  it('★ v3.11.2: radio-stats.js 为纯即时 SQL 统计，无蒸馏引用', () => {
    const src = read('layer2-local-brain/radio-stats.js');
    expect(src).not.toMatch(/taste_profile|genre_cache|ncm_playlist_sync/i);
    expect(src).not.toMatch(/distill/i);
    // 只读：不得包含任何写入语句
    expect(src).not.toMatch(/INSERT\s+INTO|UPDATE\s+\w+\s+SET|DELETE\s+FROM/i);
  });

  it('★ v3.11.3: persona 支持 playNow 点播且不再限制 say 长度（流式讲解）', () => {
    const persona = read('layer3-context/prompts/persona.md');
    expect(persona).toMatch(/playNow/);
    expect(persona).toMatch(/流式逐句上屏/);
    // 旧约束不得回潮：say 曾被硬性限制为 1-2 句/100 字，导致讲解类对话过于简短
    expect(persona).not.toMatch(/不超过 ?100 ?字/);
    expect(persona).not.toMatch(/1-2 句/);
  });

  it('★ 密钥单一来源：DEEPSEEK_API_KEY 只能从 config/secrets.json 读取，全局统一经 brain/client.js 分发', () => {
    // 收集全部源码文件（layer1/2/3 + electron），存相对路径
    const files = [];
    const walk = (dir, base) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (['node_modules', 'artifacts'].includes(e.name)) continue;
        const p = path.join(dir, e.name);
        const rel = (base ? base + '/' : '') + e.name;
        if (e.isDirectory()) walk(p, rel);
        else if (/\.(js|mjs)$/.test(e.name)) files.push(rel);
      }
    };
    for (const d of ['layer1-external', 'layer2-local-brain', 'layer3-context', 'electron']) {
      walk(path.join(ROOT, d), d);
    }
    const rel = files.map(f => ({ f, src: fs.readFileSync(path.join(ROOT, f), 'utf8') }));

    // 1) 唯一读取点：真正读 secrets.json 的文件只能是 brain/client.js
    //    （speech.js 注释里提到 secrets.json 但没有读取逻辑，允许通过）
    const readers = rel.filter(({ src }) => /secrets\.json/.test(src) && /readFileSync|existsSync/.test(src));
    expect(readers.map(x => x.f)).toEqual(['layer1-external/brain/client.js']);

    // 2) 分发链：除 client.js 外，只有 speech.js（ASR/TTS）经 getSecrets 获取 Key，
    //    且必须 import 自 brain/client.js（禁止自行读取）
    const secretRefs = rel.filter(({ f, src }) => f !== 'layer1-external/brain/client.js' && /getSecrets|loadSecrets/.test(src));
    expect(secretRefs.map(x => x.f)).toEqual(['layer1-external/brain/speech.js']);
    expect(read('layer1-external/brain/speech.js')).toMatch(/import\s*{\s*getSecrets\s*}\s*from\s*'\.\/client\.js'/);

    // 3) 禁止环境变量读取 Key（配置只有 secrets.json 一个来源）
    expect(rel.filter(({ src }) => /process\.env\.DEEPSEEK_API_KEY/.test(src)).map(x => x.f)).toEqual([]);

    // 4) 禁止硬编码 Key（sk- + 20 位以上 hex/字母数字）
    expect(rel.filter(({ src }) => /sk-[0-9a-f]{20,}/i.test(src)).map(x => x.f)).toEqual([]);

    // 5) Authorization 请求头只允许出现在 speech.js，且值必须来自 getSecrets()
    const auth = rel.filter(({ src }) => /Authorization/.test(src));
    expect(auth.map(x => x.f)).toEqual(['layer1-external/brain/speech.js']);
    expect(auth[0].src).toMatch(/getSecrets\(\)/);
  });

  it('SCHEMA 不再创建 taste_profile / genre_cache / ncm_playlist_sync / plays', () => {
    expect(SCHEMA).not.toMatch(/CREATE TABLE IF NOT EXISTS\s+(taste_profile|genre_cache|ncm_playlist_sync|plays)\b/);
    expect(SCHEMA).not.toMatch(/idx_plays_/);
    expect(SCHEMA).toMatch(/CREATE TABLE IF NOT EXISTS\s+radio_sessions\b/);
    // 仍需保留启动清理逻辑（★ v3.10.5: plays 表退役，旧库启动时 DROP）
    const stateSrc = read('layer2-local-brain/state.js');
    expect(stateSrc).toMatch(/dropRetiredTables/);
    expect(stateSrc).toMatch(/'plays'/);
  });

  it('REQUIREMENTS 不再包含旧的蒸馏摘要/双界面/隐私只传统计摘要描述，且包含排期', () => {
    const doc = read('docs/product/REQUIREMENTS.md');
    expect(doc).not.toMatch(/只接收蒸馏后的摘要/);
    expect(doc).not.toMatch(/桌面 GUI \+ CLI 终端/);
    expect(doc).not.toMatch(/支持两种模式/);
    expect(doc).not.toMatch(/不支持蒸馏/);
    expect(doc).toMatch(/## 0\.3 未来规划与排期/);
    expect(doc).toMatch(/v3\.11\.0/);
    expect(doc).toMatch(/流式输出/);
    expect(doc).toMatch(/v3\.11\.1/);
    expect(doc).toMatch(/v3\.11\.2/);
    expect(doc).toMatch(/v3\.11\.3/);
    expect(doc).toMatch(/v3\.12\.0/);
    expect(doc).toMatch(/v3\.12\.1/);
    expect(doc).toMatch(/v3\.12\.2/);
    expect(doc).toMatch(/v3\.12\.3/);
    expect(doc).toMatch(/v3\.12\.4/);
    expect(doc).toMatch(/v3\.13\.0/);
    expect(doc).toMatch(/启动开机动画/);
    expect(doc).toMatch(/v3\.14\.0/);
    expect(doc).toMatch(/真实雨窗/);
    expect(doc).toMatch(/v3\.15\.0/);
    expect(doc).toMatch(/晨光车窗/);
    // v4.0.0（QQ 备选音源/云同步）已于 2026-12-24 由用户决定取消，不再要求排期
  });

  it('★ v3.15.0: 通勤/燃动/专注三套场景落地（晨光车窗 / 霓虹脉冲 / 深流自习室）', () => {
    const html = read('electron/renderer/index.html');
    const main = read('electron/main.js');
    const renderer = read('electron/renderer/renderer.js');
    const sceneRenderer = read('electron/renderer/scene-renderer.js');
    const commute = read('electron/renderer/scenes/commute-scene.js');
    const workout = read('electron/renderer/scenes/workout-scene.js');
    const study = read('electron/renderer/scenes/study-scene.js');
    for (const k of ['commute', 'workout', 'study']) {
      expect(html).toMatch(new RegExp(`id="scene-hud-${k}"`));
      expect(main).toMatch(new RegExp(`/scenes/${k}-scene\\.js`));
      expect(main).toMatch(new RegExp(`/audio/${k}-loop\\.wav`));
      expect(fs.existsSync(path.join(ROOT, `electron/renderer/audio/${k}-loop.wav`))).toBe(true);
    }
    expect(html).toMatch(/id="commute-speed"/);
    expect(html).toMatch(/id="workout-energy"/);
    expect(html).toMatch(/id="study-atmosphere"/);
    expect(html).toMatch(/id="study-breath-toggle"/);
    expect(renderer).toMatch(/window\.DeepAudioAudio/);
    expect(sceneRenderer).toMatch(/commuteSpeed/);
    expect(sceneRenderer).toMatch(/workoutEnergy/);
    expect(sceneRenderer).toMatch(/studyBreath/);
    expect(commute).toMatch(/commute-rays-overlay|commute-sweep/);
    expect(sceneRenderer).toMatch(/preservesPitch/);
    expect(workout).toMatch(/createAnalyser/);
    expect(workout).toMatch(/0\.08/);
    expect(workout).toMatch(/0\.4/);
    expect(workout).toMatch(/disconnect\(analyser\)/);
    expect(workout).toMatch(/uPulse/);
    expect(study).toMatch(/snoise/);
    expect(study).toMatch(/studyHalo|study-edge-halo/);
    expect(study).toMatch(/saturate\(\.3\)|saturate\(0\.3\)/);
  });

  it('★ v3.14.0: Murmur 真实场景系统落地（SceneRenderer / 雨窗 / 星空 / 环境音 / 封面代理 / raindrop-fx）', () => {
    const html = read('electron/renderer/index.html');
    const main = read('electron/main.js');
    const renderer = read('electron/renderer/renderer.js');
    const consoleUi = read('electron/renderer/console-ui.js');
    const sceneRenderer = read('electron/renderer/scene-renderer.js');
    const rain = read('electron/renderer/scenes/rain-scene.js');
    const midnight = read('electron/renderer/scenes/midnight-scene.js');
    const pkg = JSON.parse(read('package.json'));
    expect(html).toMatch(/id="scene-stage"/);
    expect(html).toMatch(/id="scene-hud"/);
    expect(html).toMatch(/id="rain-intensity"/);
    expect(main).toMatch(/['"]\/api\/cover['"]/);
    expect(main).toMatch(/\/scenes\/rain-scene\.js/);
    expect(main).toMatch(/\/vendor\/raindrop-fx\.js/);
    expect(renderer).toMatch(/SceneRenderer\?\.setTrack/);
    expect(consoleUi).toMatch(/SceneRenderer\?\.setMuted/);
    expect(sceneRenderer).toMatch(/dynamic import|import\(SCENE_URLS\[key\]\)/);
    expect(sceneRenderer).toMatch(/da_rain_intensity/);
    expect(sceneRenderer).toMatch(/prefers-reduced-motion/);
    expect(rain).toMatch(/window\.RaindropFX/);
    expect(rain).toMatch(/WEBGL_lose_context/);
    expect(midnight).toMatch(/GALAXY_FRAGMENT/);
    expect(midnight).toMatch(/meteorFly|meteor/);
    expect(fs.existsSync(path.join(ROOT, 'electron/renderer/scenes/galaxy-shader.js'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'electron/renderer/audio/rain-loop.wav'))).toBe(true);
    expect(fs.existsSync(path.join(ROOT, 'electron/renderer/audio/night-loop.wav'))).toBe(true);
    expect(pkg.dependencies['raindrop-fx']).toBeTruthy();
  });

  it('★ 场景切台性能优化与 scenes E2E 套件（延迟 WebGL / 低分辨率合成 / 精灵缓存 / 轻量着色器）', () => {
    const pkg = JSON.parse(read('package.json'));
    const e2e = read('tests/e2e/run-e2e.mjs');
    const sceneRenderer = read('electron/renderer/scene-renderer.js');
    const rain = read('electron/renderer/scenes/rain-scene.js');
    const midnight = read('electron/renderer/scenes/midnight-scene.js');
    const galaxy = read('electron/renderer/scenes/galaxy-shader.js');
    const commute = read('electron/renderer/scenes/commute-scene.js');
    const workout = read('electron/renderer/scenes/workout-scene.js');
    const study = read('electron/renderer/scenes/study-scene.js');
    const css = read('electron/renderer/scenes.css');
    // E2E 专项模式与脚本
    expect(pkg.scripts['test:e2e:scenes']).toBeTruthy();
    expect(pkg.scripts['test:e2e:scenes']).toMatch(/--mode=scenes/);
    expect(e2e).toMatch(/\['v3', 'scenes'\]/);
    expect(e2e).toMatch(/runSceneFlow/);
    expect(e2e).toMatch(/S-04/);
    expect(e2e).toMatch(/切台准备 <1s/);
    expect(e2e).toMatch(/快速连续切台/);
    expect(e2e).toMatch(/expectedSceneAccent/);
    expect(e2e).toMatch(/da_songs_view/);
    // SceneRenderer：同步调度不再人为延迟、空闲预加载、切台状态 telemetry
    expect(sceneRenderer).toMatch(/function scheduleSync\(delay = 0\)/);
    expect(sceneRenderer).toMatch(/maybePreloadScenes/);
    expect(sceneRenderer).toMatch(/trackTitle:/);
    // 雨窗：低分辨率合成、0.85x 内部渲染、延迟启动、首帧淡入（避免黑屏空窗）
    expect(rain).toMatch(/DPR_MAX = 1\.25/);
    expect(rain).toMatch(/Math\.min\(560,/);
    expect(rain).toMatch(/Math\.min\(window\.devicePixelRatio \|\| 1, 1\) \* 0\.85/);
    expect(rain).toMatch(/scheduleGlInit/);
    expect(rain).toMatch(/waitFrames\(entry, 3\)/);
    expect(rain).toMatch(/setTimeout\(r, 960\)/);
    // 雨窗唯一常驻实例（raindrop-fx 二次创建黑屏）：自定义 rAF 驱动 fx.update，切走仅暂停隐藏
    expect(rain).toMatch(/fx\.update\(\{ dt: 0\.03/);
    expect(sceneRenderer).toMatch(/PERSISTENT_KEYS = new Set\(\['rainy'\]\)/);
    expect(sceneRenderer).toMatch(/PERSISTENT_KEYS\.has\(key\)/);
    expect(e2e).toMatch(/rainy\*\.revisit/);
    // 星空：PALETTE 轻量星色 + 0.6x 内部渲染 + 3 层 + 延迟启动
    expect(galaxy).toMatch(/#ifdef PALETTE/);
    expect(midnight).toMatch(/GALAXY_SCALE = 0\.6/);
    expect(midnight).toMatch(/STAR_COLORS/);
    expect(midnight).toMatch(/scheduleGalaxy/);
    // 通勤台：低分辨率背景 + 延迟光束 + 散景移入 shader + 精灵缓存
    expect(commute).toMatch(/Math\.min\(560,/);
    expect(commute).toMatch(/scheduleRays/);
    expect(commute).toMatch(/uBokeh/);
    expect(commute).toMatch(/getDustSprite/);
    expect(commute).not.toMatch(/commute-bokeh-overlay/);
    // 燃动台 / 专注台：低分辨率背景 + 延迟 WebGL + 精灵缓存 + 轻量内部分辨率
    expect(workout).toMatch(/Math\.min\(560,/);
    expect(workout).toMatch(/scheduleBeams/);
    expect(workout).toMatch(/getEmberSprite/);
    expect(study).toMatch(/Math\.min\(560,/);
    expect(study).toMatch(/scheduleAurora/);
    expect(study).toMatch(/getDustSprite/);
    expect(study).toMatch(/Math\.round\(vw \* 0\.45\)/);
    // CSS：大面板不再对运动中的全屏场景做逐帧 backdrop 重模糊；小 HUD 玻璃保留 20px；场景层隔离绘制
    expect(css).toMatch(/\.scene-layer \{[\s\S]*?contain: paint;/);
    expect(css).toMatch(/body\[data-scene="commute"\] \.console,\s*body\[data-scene="commute"\] \.main \{[\s\S]*?backdrop-filter: none;/);
    expect(css).toMatch(/body\[data-scene="rainy"\] \.console,\s*body\[data-scene="rainy"\] \.main \{[\s\S]*?backdrop-filter: none;/);
    expect(css).toMatch(/\.scene-hud \{[\s\S]*?backdrop-filter: blur\(20px\)/);
    expect(css).not.toMatch(/commute-rays-overlay[^}]*mix-blend-mode/);
    expect(css).toMatch(/body\[data-scene="study"\] \.console,\s*body\[data-scene="study"\] \.main \{[\s\S]*?backdrop-filter: none;/);
  });

  it('★ v3.13.0: 启动开机动画与聆听室主题落地（boot.js / 路由 / 场景皮肤 / 封面墙）', () => {
    const boot = read('electron/renderer/boot.js');
    const html = read('electron/renderer/index.html');
    const main = read('electron/main.js');
    const renderer = read('electron/renderer/renderer.js');
    const consoleUi = read('electron/renderer/console-ui.js');
    expect(boot).toMatch(/BootScreen/);
    expect(boot).toMatch(/SIGNAL SCAN/);
    expect(boot).toMatch(/ON AIR/);
    expect(html).toMatch(/id="boot-overlay"/);
    expect(html).toMatch(/class="login-scene"/);
    expect(html).toMatch(/id="console-vinyl"/);
    expect(html).toMatch(/id="btn-songs-view"/);
    expect(main).toMatch(/['"]\/boot\.js['"]/);
    expect(renderer).toMatch(/BootScreen\.reveal/);
    expect(renderer).toMatch(/da_songs_view/);
    expect(consoleUi).toMatch(/dataset\.scene/);
  });
});
