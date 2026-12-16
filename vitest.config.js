import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Windows 下并行 worker 写临时 SSR 缓存偶发 EPERM，改为串行执行
    fileParallelism: false,
  },
});
