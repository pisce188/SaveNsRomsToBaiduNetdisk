// 从网页脚本中提取包含指定 key 的 JSON 对象（用于百度分享页的 loginstate 数据）。

import { parseJson } from './http.mjs';

export function extractJsonObjectWithKey(html, key) {
  const needle = `"${key}"`;
  const text = String(html || '');
  let from = 0;
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const at = text.indexOf(needle, from);
    if (at < 0) break;
    let start = text.lastIndexOf('{', at);
    for (let tried = 0; start >= 0 && tried < 120; tried += 1) {
      const end = findMatchingBrace(text, start);
      if (end > at) {
        const chunk = text.slice(start, end + 1);
        if (chunk.length <= 800000) {
          const parsed = parseJson(chunk);
          if (parsed && typeof parsed === 'object' && key in parsed) return parsed;
        }
      }
      start = text.lastIndexOf('{', start - 1);
    }
    from = at + needle.length;
  }
  return null;
}

function findMatchingBrace(text, start) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < text.length; i += 1) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth += 1;
    else if (ch === '}') {
      depth -= 1;
      if (depth === 0) return i;
    }
  }
  return -1;
}
