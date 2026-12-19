// 飞书公开分享的多维表格查询页：匿名会话 + list_records 分页抓取 + 归一化。
// 该分享页无需登录；接口需要页面分配的匿名会话 Cookie 与 x-csrftoken。

import { CookieJar, UpstreamError, httpRequest, parseJson, sleep } from './http.mjs';
import { extractJsonObjectWithKey } from './html.mjs';

export const SOURCE = {
  origin: 'https://lcnacj6svcnr.feishu.cn',
  pageUrl: 'https://lcnacj6svcnr.feishu.cn/share/base/query/shrcnrDf1C1ytsCL7EHBV1ixUnq',
  shareToken: 'shrcnrDf1C1ytsCL7EHBV1ixUnq',
  recordsApi: '/space/api/bitable/form/external/list_records',
  shareApi: '/space/api/bitable/form/external/get_share',
  pageSize: 20,
  fallbackTitle: '浅夏的 NS(switch) 游戏清单，持续更新！',
};

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

const FIELDS = {
  title: 'fldHGsQoto',
  baidu: 'fldzIebB8b',
  quark: 'fldxNm9RiP',
  type: 'fldsJLHDuK',
  category: 'fldzMgNUtX',
  recommend: 'fldP7ePQQb',
  updatedAt: 'fldDXYqeep',
  intro: 'fldk5b52Q1',
};

class FeishuClient {
  constructor() {
    this.jar = new CookieJar();
    this.sessionPromise = null;
    this.refreshPromise = null;
  }

  async ensureSession(force = false) {
    if (force) this.sessionPromise = null;
    if (!this.sessionPromise) {
      this.sessionPromise = (async () => {
        const jar = new CookieJar();
        const response = await httpRequest(jar, SOURCE.pageUrl, {
          headers: {
            'user-agent': UA,
            accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
            'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
          },
          timeoutMs: 30000,
        });
        if (response.status >= 400) {
          throw new UpstreamError(`打开飞书分享页失败（HTTP ${response.status}）`, 'FEISHU_PAGE');
        }
        if (!jar.get('session') && !jar.get('_csrf_token')) {
          throw new UpstreamError('未能取得飞书匿名会话 Cookie，请稍后重试', 'FEISHU_SESSION');
        }
        this.jar = jar;
      })().catch((error) => {
        this.sessionPromise = null;
        throw error;
      });
    }
    await this.sessionPromise;
  }

  async refreshSession() {
    if (!this.refreshPromise) {
      this.refreshPromise = (async () => {
        this.sessionPromise = null;
        await this.ensureSession(true);
      })().finally(() => {
        this.refreshPromise = null;
      });
    }
    return this.refreshPromise;
  }

  async postJson(pathname, payload, { retried = false } = {}) {
    await this.ensureSession();
    const headers = {
      'content-type': 'application/json',
      accept: 'application/json, text/plain, */*',
      origin: SOURCE.origin,
      referer: SOURCE.pageUrl,
      'user-agent': UA,
    };
    const csrf = this.jar.get('_csrf_token');
    if (csrf) headers['x-csrftoken'] = csrf;

    const response = await httpRequest(this.jar, `${SOURCE.origin}${pathname}`, {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      timeoutMs: 30000,
    });
    const data = parseJson(response.body);

    const needNewSession =
      !data ||
      data.code === 5 ||
      /login required/i.test(String(data.msg || '')) ||
      (response.status === 403 && !data);
    if (needNewSession) {
      if (retried) {
        throw new UpstreamError(
          data?.msg ? `飞书接口会话失效：${data.msg}` : `飞书接口返回异常（HTTP ${response.status}）`,
          'FEISHU_SESSION',
        );
      }
      await this.refreshSession();
      return this.postJson(pathname, payload, { retried: true });
    }
    if (data.code !== 0) {
      throw new UpstreamError(`飞书接口错误：${data.msg || `code ${data.code}`}`, 'FEISHU_API');
    }
    return data;
  }

  async fetchShareMeta() {
    try {
      const response = await this.postJson(SOURCE.shareApi, { shareToken: SOURCE.shareToken });
      const inner = response.data?.data;
      const parsed = typeof inner === 'string' ? parseJson(inner) : inner;
      return {
        title: typeof parsed?.name === 'string' ? cleanText(parsed.name).trim() : '',
      };
    } catch {
      return { title: '' };
    }
  }
}

// ---------- 文本与链接归一化 ----------

const ZERO_WIDTH = /[\u200b-\u200d\u2060\ufeff]/g;
const BAIDU_URL_RE =
  /(?:https?:\/\/)?pan\.baidu\.com\/(?:s\/[0-9A-Za-z_-]+|share\/init\?surl=[0-9A-Za-z_-]+)(?:\?[A-Za-z0-9_=&%./+-]*)?/g;
const SHARE_KEY_RE = /^1[0-9A-Za-z_-]{22}$/;
const PWD_TEXT_RE = /提取码\s*[：:]?\s*([0-9A-Za-z]{4})/;
const PWD_RE = /^[0-9A-Za-z]{4}$/;
const QUARK_URL_RE = /https?:\/\/pan\.quark\.cn\/s\/[0-9A-Za-z]+/g;

function cleanText(value) {
  return String(value ?? '').replace(ZERO_WIDTH, '');
}

function getSegments(value) {
  if (!value) return [];
  if (Array.isArray(value)) return value;
  if (Array.isArray(value.value)) return value.value;
  if (typeof value === 'string') return [{ type: 'text', text: value }];
  return [];
}

function segmentsText(segments) {
  return cleanText(
    segments
      .map((segment) => (typeof segment === 'string' ? segment : segment?.text || ''))
      .join(''),
  );
}

function richText(value, { keepNewlines = false } = {}) {
  const text = segmentsText(getSegments(value));
  if (!keepNewlines) return text.replace(/\s+/g, ' ').trim();
  return text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .join('\n');
}

function extractBaiduLinks(value) {
  let segments;
  if (typeof value === 'string') segments = [{ type: 'text', text: value }];
  else if (Array.isArray(value)) segments = value;
  else segments = Array.isArray(value?.value) ? value.value : [];

  const text = segmentsText(segments).trim();
  let rawUrls = [...text.matchAll(BAIDU_URL_RE)].map((match) => match[0]);
  if (rawUrls.length === 0) {
    // 文本里没写链接时，退回富文本超链接字段（只认 pan.baidu.com，避免把夸克等链接算进来）
    rawUrls = segments
      .map((segment) => (typeof segment === 'object' ? segment?.link : null))
      .filter((link) => typeof link === 'string' && /pan\.baidu\.com\//i.test(link));
  }

  const links = [];
  const seen = new Set();
  for (const raw of rawUrls) {
    const link = canonicalBaiduLink(raw, text);
    if (!link || seen.has(link.url)) continue;
    seen.add(link.url);
    links.push(link);
  }
  return links;
}

function canonicalBaiduLink(raw, text) {
  let value = String(raw).trim().replace(/&amp;/g, '&');
  if (!value) return null;
  if (!/^https?:\/\//i.test(value)) value = `https://${value.replace(/^\/+/, '')}`;

  let url;
  try {
    url = new URL(value);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol) || url.hostname !== 'pan.baidu.com') return null;

  let shareKey = '';
  if (url.pathname.startsWith('/s/')) {
    shareKey = decodeURIComponent(url.pathname.slice(3)).replace(/\/+$/, '');
  } else if (url.pathname === '/share/init') {
    const surl = url.searchParams.get('surl') || '';
    if (surl) shareKey = SHARE_KEY_RE.test(surl) ? surl : `1${surl}`;
  } else {
    return null;
  }
  if (!SHARE_KEY_RE.test(shareKey)) return null;

  let pwd = (url.searchParams.get('pwd') || '').trim();
  if (!pwd && text) {
    const match = PWD_TEXT_RE.exec(text);
    if (match) pwd = match[1];
  }
  if (pwd && !PWD_RE.test(pwd)) pwd = '';

  return {
    url: `https://pan.baidu.com/s/${shareKey}${pwd ? `?pwd=${pwd}` : ''}`,
    pwd,
    shareKey,
  };
}

function extractQuarkLinks(value) {
  const segments = getSegments(value);
  const text = segmentsText(segments).trim();
  let rawUrls = [...text.matchAll(QUARK_URL_RE)].map((match) => match[0]);
  if (rawUrls.length === 0) {
    rawUrls = segments
      .map((segment) => (typeof segment === 'object' ? segment?.link : null))
      .filter((link) => typeof link === 'string' && /pan\.quark\.cn\/s\//i.test(link));
  }
  const out = [];
  for (const raw of rawUrls) {
    try {
      const url = new URL(raw);
      if (url.hostname !== 'pan.quark.cn') continue;
      const normalized = `https://pan.quark.cn${url.pathname}`;
      if (!out.includes(normalized)) out.push(normalized);
    } catch {
      // 忽略无法解析的链接
    }
  }
  return out;
}

function buildOptionMap(fieldMap, fieldId) {
  const options = fieldMap?.[fieldId]?.property?.options;
  const map = new Map();
  if (Array.isArray(options)) {
    for (const option of options) {
      if (option && option.id != null) map.set(String(option.id), String(option.name ?? ''));
    }
  }
  return map;
}

function normalizeRecord(recordId, record, index, maps) {
  const value = (fieldId) => {
    const holder = record?.[fieldId];
    return holder && typeof holder === 'object' ? holder.value : undefined;
  };
  const optionName = (map, optionId) => {
    if (optionId == null) return '';
    const id = typeof optionId === 'object' ? optionId.id ?? optionId.text : optionId;
    if (id == null) return '';
    return map.get(String(id)) || String(id);
  };

  const title = richText(value(FIELDS.title)) || '（未命名资源）';
  const category = optionName(maps.category, value(FIELDS.category));
  const type = optionName(maps.type, value(FIELDS.type));

  const recommendRaw = value(FIELDS.recommend);
  const recommendList = Array.isArray(recommendRaw)
    ? recommendRaw
    : recommendRaw == null || recommendRaw === ''
      ? []
      : [recommendRaw];
  const recommendations = recommendList
    .map((item) => optionName(maps.recommend, item))
    .filter(Boolean);

  const updatedRaw = value(FIELDS.updatedAt);
  const updatedAt = Number(updatedRaw);
  const intro = richText(value(FIELDS.intro), { keepNewlines: true });

  return {
    id: String(recordId),
    index,
    title,
    category,
    type,
    recommendations,
    updatedAt: Number.isFinite(updatedAt) && updatedAt > 0 ? updatedAt : null,
    intro,
    baidu: extractBaiduLinks(value(FIELDS.baidu)),
    quark: extractQuarkLinks(value(FIELDS.quark)),
  };
}

async function fetchRecordsPage(client, offset) {
  const response = await client.postJson(SOURCE.recordsApi, {
    filter: JSON.stringify({ conditions: [], conjunction: 'and' }),
    offset: String(offset),
    shareToken: SOURCE.shareToken,
  });
  const data = response.data;
  if (!data || typeof data !== 'object') {
    throw new UpstreamError('飞书接口返回数据结构异常', 'FEISHU_BAD_DATA');
  }
  return data;
}

async function fetchRecordsPageWithRetry(client, offset) {
  let lastError;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    try {
      return await fetchRecordsPage(client, offset);
    } catch (error) {
      lastError = error;
      if (attempt < 3) await sleep(350 * (attempt + 1) + Math.floor(Math.random() * 250));
    }
  }
  throw lastError;
}

/**
 * 抓取整张清单并归一化成 items。
 * @param {{ onProgress?: (p: {processed:number,total:number}) => void, concurrency?: number }} options
 */
export async function fetchAllItems(options = {}) {
  const { onProgress, concurrency = 4 } = options;
  const client = new FeishuClient();
  await client.ensureSession();
  onProgress?.({ processed: 0, total: 0 });

  const shareMeta = await client.fetchShareMeta();
  const first = await fetchRecordsPageWithRetry(client, 0);
  const total = Number(first.total) || 0;
  if (!total) throw new UpstreamError('飞书清单返回空数据（total=0）', 'FEISHU_EMPTY');

  const step = Number(first.nextOffset) > 0 ? Number(first.nextOffset) : SOURCE.pageSize;
  const offsets = [];
  for (let offset = step; offset < total; offset += step) offsets.push(offset);

  const pages = new Map([[0, first]]);
  let processed = Math.min(total, (first.recordIDs || []).length);
  onProgress?.({ processed, total });

  let cursor = 0;
  async function worker() {
    for (;;) {
      const idx = cursor;
      cursor += 1;
      if (idx >= offsets.length) return;
      const offset = offsets[idx];
      const page = await fetchRecordsPageWithRetry(client, offset);
      pages.set(offset, page);
      processed += (page.recordIDs || []).length;
      onProgress?.({ processed: Math.min(processed, total), total });
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(concurrency, offsets.length) }, () => worker()),
  );

  const fieldMap = first.fieldMap || {};
  const maps = {
    category: buildOptionMap(fieldMap, FIELDS.category),
    type: buildOptionMap(fieldMap, FIELDS.type),
    recommend: buildOptionMap(fieldMap, FIELDS.recommend),
  };

  const orderedIds = [];
  const records = new Map();
  for (const offset of [0, ...offsets].sort((a, b) => a - b)) {
    const page = pages.get(offset);
    if (!page) continue;
    for (const recordId of page.recordIDs || []) {
      if (records.has(recordId)) continue;
      const record = page.recordMap?.[recordId];
      if (!record) continue;
      records.set(recordId, record);
      orderedIds.push(recordId);
    }
  }

  const items = orderedIds.map((recordId, index) =>
    normalizeRecord(recordId, records.get(recordId), index, maps),
  );
  const withBaidu = items.filter((item) => item.baidu.length > 0).length;

  return {
    meta: {
      sourceUrl: SOURCE.pageUrl,
      sourceTitle: shareMeta.title || SOURCE.fallbackTitle,
      total,
      itemCount: items.length,
      withBaidu,
      pageStep: step,
      fetchedAt: new Date().toISOString(),
    },
    items,
  };
}
