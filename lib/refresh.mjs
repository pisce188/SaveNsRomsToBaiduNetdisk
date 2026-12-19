// 刷新并落盘清单数据（原子替换 data/items.json）。

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { fetchAllItems } from './feishu.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = path.join(ROOT, 'data');
export const DATA_FILE = path.join(DATA_DIR, 'items.json');

export async function refreshData(options = {}) {
  const { meta, items } = await fetchAllItems({ onProgress: options.onProgress });
  const payload = { meta, items };
  await fs.mkdir(DATA_DIR, { recursive: true });
  const tmpFile = `${DATA_FILE}.tmp`;
  await fs.writeFile(tmpFile, JSON.stringify(payload), 'utf8');
  await fs.rename(tmpFile, DATA_FILE);
  return payload;
}

export async function readDataFile() {
  try {
    const raw = await fs.readFile(DATA_FILE, 'utf8');
    const payload = JSON.parse(raw);
    if (!payload || !Array.isArray(payload.items) || !payload.meta) return null;
    return payload;
  } catch {
    return null;
  }
}
