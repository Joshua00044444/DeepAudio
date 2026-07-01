#!/usr/bin/env node

/**
 * DeepAudio CLI 入口
 *
 * 启动顺序：state.db → NCM 账号检查 → 调度器 → REPL
 */

import logger from '../layer2-local-brain/logger.js';
import { initDB, closeDB } from '../layer2-local-brain/state.js';
import { startScheduler, stopScheduler } from '../layer2-local-brain/scheduler.js';
import { startREPL, stopREPL } from '../layer4-cli/repl.js';

// ---------------------------------------------------------------------------
// Graceful shutdown
// ---------------------------------------------------------------------------

function setupShutdown() {
  const cleanup = () => {
    stopScheduler();
    closeDB();
    process.exit(0);
  };

  process.on('SIGINT', cleanup);
  process.on('SIGTERM', cleanup);
  process.on('uncaughtException', (err) => {
    logger.error('uncaughtException', { error: err.message, stack: err.stack });
    closeDB();
    process.exit(1);
  });
  process.on('unhandledRejection', (reason) => {
    logger.error('unhandledRejection', { reason });
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  console.log('');

  try {
    // 1) 初始化数据库（异步 — sql.js WASM 加载）
    logger.info('Initializing state.db...');
    await initDB();

    // 2) 检查网易云登录状态（不阻塞启动）
    try {
      const { initNCM } = await import('../layer1-external/ncm/account.js');
      const status = await initNCM();
      if (status.loggedIn) {
        logger.info(`NCM: logged in as ${status.nickname || 'user'} (ID: ${status.userId || 'unknown'})`);

        // ★ v3.1: 自动触发智能同步（有缓存就用缓存，否则增量拉取）
        try {
          const { smartSync } = await import('../layer1-external/ncm/sync-manager.js');
          const syncResult = await smartSync({ force: false, maxCacheAge: 24 * 60 * 60 * 1000 });
          if (syncResult.fromCache) {
            logger.info(`NCM: using cached data — ${syncResult.totalSongs} songs (${syncResult.ageStr})`);
          } else {
            logger.info(`NCM: auto-synced — ${syncResult.totalSongs} songs (liked: ${syncResult.counts?.liked}, playlists: ${syncResult.counts?.playlists}, history: ${syncResult.counts?.history})`);
          }
        } catch (syncErr) {
          logger.warn('NCM auto-sync skipped', { error: syncErr.message });
        }
      } else {
        logger.info('NCM: not logged in — use ncm:login to authenticate');
      }
    } catch (e) {
      logger.warn('NCM init skipped', { error: e.message });
    }

    // 3) 启动调度器
    try {
      startScheduler();
    } catch (e) {
      logger.warn('Scheduler start skipped', { error: e.message });
    }

    // 4) 注册退出清理
    setupShutdown();

    // 5) 启动 CLI REPL（阻塞）
    startREPL();
  } catch (err) {
    logger.error('Failed to start DeepAudio', { error: err.message, stack: err.stack });
    closeDB();
    process.exit(1);
  }
}

main();
