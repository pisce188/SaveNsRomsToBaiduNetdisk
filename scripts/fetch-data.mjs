#!/usr/bin/env node
// 手动运行：npm run fetch —— 从飞书公开清单抓取全量记录并写入 data/items.json

import { refreshData } from '../lib/refresh.mjs';

const startedAt = Date.now();
let lastPrint = 0;

try {
  const { meta } = await refreshData({
    onProgress: ({ processed, total }) => {
      const now = Date.now();
      if (total === 0) {
        if (now - lastPrint > 1000) {
          lastPrint = now;
          console.log('正在连接飞书并取得匿名会话…');
        }
        return;
      }
      if (now - lastPrint > 600 || processed === total) {
        lastPrint = now;
        console.log(`同步进度 ${processed}/${total}`);
      }
    },
  });
  console.log(
    `完成：共 ${meta.itemCount} 条记录（源站 total=${meta.total}），其中 ${meta.withBaidu} 条带百度网盘链接；耗时 ${(
      (Date.now() - startedAt) /
      1000
    ).toFixed(1)}s`,
  );
} catch (error) {
  console.error(`同步失败：${error.message}`);
  process.exitCode = 1;
}
