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
    const doc = read('docs/REQUIREMENTS.md');
    expect(doc).not.toMatch(/只接收蒸馏后的摘要/);
    expect(doc).not.toMatch(/桌面 GUI \+ CLI 终端/);
    expect(doc).not.toMatch(/支持两种模式/);
    expect(doc).not.toMatch(/不支持蒸馏/);
    expect(doc).toMatch(/## 0\.3 未来规划与排期/);
    expect(doc).toMatch(/v3\.11\.0/);
    expect(doc).toMatch(/流式输出/);
    expect(doc).toMatch(/v3\.11\.1/);
    expect(doc).toMatch(/v3\.11\.2/);
    expect(doc).toMatch(/v4\.0\.0/);
  });
});
