/**
 * sync-service 单飞 + SSE 事件单测（v3.8.0）
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

vi.mock('../layer1-external/ncm/user-data.js', () => ({
  syncAll: vi.fn(),
}));

vi.mock('../layer1-external/ncm/sync-manager.js', () => ({
  updateSyncState: vi.fn(),
  getCachedSongCounts: vi.fn(() => ({ total: 5 })),
}));

import { syncNow, isSyncing } from '../layer1-external/ncm/sync-service.js';
import { syncAll } from '../layer1-external/ncm/user-data.js';
import { updateSyncState } from '../layer1-external/ncm/sync-manager.js';

beforeEach(() => {
  vi.clearAllMocks();
  globalThis._broadcastSSE = vi.fn();
});

describe('sync-service 单飞同步', () => {
  it('并发触发复用同一个 Promise，只执行一次 syncAll，并广播 sync-start/sync-done', async () => {
    let resolveSync;
    syncAll.mockReturnValueOnce(new Promise(r => { resolveSync = r; }));

    const p1 = syncNow('1001', { trigger: 'startup' });
    const p2 = syncNow('1001', { trigger: 'manual' });

    expect(isSyncing('1001')).toBe(true);
    expect(syncAll).toHaveBeenCalledTimes(1);

    resolveSync({ liked: 5, added: 1, removed: 0, dailySongs: 2, dailyPlaylists: 1 });
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(r1).toBe(r2);
    expect(r1.totalSongs).toBe(5);
    expect(isSyncing('1001')).toBe(false);
    expect(updateSyncState).toHaveBeenCalledWith('1001', expect.objectContaining({ status: 'done', likedCount: 5 }));

    const events = globalThis._broadcastSSE.mock.calls.map(c => c[0]);
    expect(events).toContain('sync-start');
    expect(events).toContain('sync-done');
    const donePayload = globalThis._broadcastSSE.mock.calls.find(c => c[0] === 'sync-done')[1];
    expect(donePayload).toMatchObject({ added: 1, removed: 0, total: 5, dailySongs: 2 });
  });

  it('同步失败时广播 sync-error 并向上抛错', async () => {
    syncAll.mockRejectedValueOnce(new Error('network down'));
    await expect(syncNow('1002', { trigger: 'startup' })).rejects.toThrow('network down');
    expect(isSyncing('1002')).toBe(false);
    const events = globalThis._broadcastSSE.mock.calls.map(c => c[0]);
    expect(events).toContain('sync-error');
    expect(updateSyncState).toHaveBeenCalledWith('1002', expect.objectContaining({ status: 'error' }));
  });

  it('缺少 uid 直接拒绝', async () => {
    await expect(syncNow('', {})).rejects.toThrow('not_logged_in');
  });
});
