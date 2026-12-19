#!/usr/bin/env node
// 本地服务：静态页面 + 飞书数据同步 + 百度网盘会话/目录/批量转存任务。
// 默认只监听 127.0.0.1；百度 Cookie 仅保存在本进程内存中，不落盘、不写日志。

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

import { DATA_FILE, readDataFile, refreshData } from './lib/refresh.mjs';
import {
  BaiduError,
  connectBaidu,
  createDirectory,
  ensureDirectory,
  listDirectories,
  normalizeTargetDir,
  transferShare,
} from './lib/baidu.mjs';
import { UpstreamError, sleep } from './lib/http.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, 'public');
const PORT = Number(process.env.PORT || 3917);
const HOST = process.env.HOST || '127.0.0.1';
const TRANSFER_DELAY_MS = Math.max(0, Number(process.env.TRANSFER_DELAY_MS ?? 1000));
const MAX_AGE_HOURS = Math.max(0, Number(process.env.DATA_MAX_AGE_HOURS ?? 24));
const MAX_JSON_BODY = 2 * 1024 * 1024;
const MAX_TASKS_PER_JOB = 5000;
const MAX_JOBS = 30;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

// ---------- 运行状态 ----------

let data = null;
let itemById = new Map();
let baiduAccount = null;
let activeJob = null;
let transferStarting = false;
const jobs = new Map();

function idleRefresh() {
  return {
    running: false,
    processed: 0,
    total: 0,
    startedAt: null,
    finishedAt: null,
    error: null,
  };
}

let refreshJob = idleRefresh();
let refreshPromise = null;

function indexItems() {
  itemById = new Map();
  if (!data) return;
  for (const item of data.items) itemById.set(item.id, item);
}

function publicRefresh() {
  const { running, processed, total, startedAt, finishedAt, error } = refreshJob;
  return { running, processed, total, startedAt, finishedAt, error };
}

function startRefresh() {
  if (refreshJob.running) return refreshJob;
  refreshJob = {
    running: true,
    processed: 0,
    total: 0,
    startedAt: new Date().toISOString(),
    finishedAt: null,
    error: null,
  };
  console.log('[数据] 开始从飞书同步清单…');
  refreshPromise = refreshData({
    onProgress: ({ processed, total }) => {
      refreshJob.processed = processed;
      refreshJob.total = total;
    },
  })
    .then((result) => {
      data = result;
      indexItems();
      refreshJob.running = false;
      if (!refreshJob.total) {
        refreshJob.total = result.meta.itemCount;
        refreshJob.processed = result.meta.itemCount;
      }
      refreshJob.finishedAt = new Date().toISOString();
      console.log(
        `[数据] 同步完成：${result.meta.itemCount} 条，其中 ${result.meta.withBaidu} 条带百度网盘链接`,
      );
    })
    .catch((error) => {
      refreshJob.running = false;
      refreshJob.finishedAt = new Date().toISOString();
      refreshJob.error = error?.message || '同步失败';
      console.error(`[数据] 同步失败：${refreshJob.error}`);
    })
    .finally(() => {
      refreshPromise = null;
    });
  return refreshJob;
}

// ---------- 转存任务 ----------

function isoNow() {
  return new Date().toISOString();
}

function newJobId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

function taskCounts(tasks) {
  const counts = { pending: 0, running: 0, success: 0, failed: 0, cancelled: 0 };
  for (const task of tasks) {
    if (Object.hasOwn(counts, task.status)) counts[task.status] += 1;
  }
  return counts;
}

function serializeJob(job) {
  const counts = taskCounts(job.tasks);
  return {
    id: job.id,
    status: job.status,
    targetDir: job.targetDir,
    createdAt: job.createdAt,
    startedAt: job.startedAt,
    finishedAt: job.finishedAt,
    cancelRequested: job.cancelRequested,
    total: job.tasks.length,
    completed: counts.success + counts.failed + counts.cancelled,
    counts,
    tasks: job.tasks.map((task) => ({
      id: task.id,
      itemId: task.itemId,
      title: task.title,
      url: task.url,
      shareKey: task.shareKey,
      status: task.status,
      message: task.message,
      savedPaths: task.savedPaths,
      errorCode: task.errorCode,
      dedupOf: task.dedupOf,
      startedAt: task.startedAt,
      finishedAt: task.finishedAt,
    })),
  };
}

function pruneJobs() {
  if (jobs.size <= MAX_JOBS) return;
  for (const [id, job] of jobs) {
    if (jobs.size <= MAX_JOBS) break;
    if (job.status !== 'running') jobs.delete(id);
  }
}

async function runJob(job, account) {
  job.startedAt = isoNow();
  try {
    for (const task of job.tasks) {
      if (task.status !== 'pending') continue;
      if (job.cancelRequested) {
        task.status = 'cancelled';
        task.message = '任务已取消';
        continue;
      }
      const prior = job.tasks.find(
        (other) =>
          other !== task && other.shareKey === task.shareKey && other.status === 'success',
      );
      if (prior) {
        task.status = 'success';
        task.dedupOf = prior.id;
        task.message = `与「${prior.title}」是同一分享链接，已合并转存`;
        task.finishedAt = isoNow();
        continue;
      }

      task.status = 'running';
      task.message = '正在打开分享并转存…';
      task.startedAt = isoNow();
      try {
        const result = await transferShare({
          account,
          shareKey: task.shareKey,
          pwd: task.pwd,
          targetDir: job.targetDir,
        });
        task.status = 'success';
        task.savedPaths = result.savedPaths;
        const names = result.savedPaths
          .map((savedPath) => path.posix.basename(savedPath))
          .filter(Boolean);
        task.message = names.length
          ? `已转存：${names.slice(0, 3).join('、')}${names.length > 3 ? ` 等 ${names.length} 项` : ''}`
          : `已转存 ${result.count} 个文件`;
      } catch (error) {
        task.status = 'failed';
        task.errorCode = error?.code || 'TRANSFER_FAILED';
        task.message = error?.message || '转存失败';
      }
      task.finishedAt = isoNow();

      const hasPending = job.tasks.some((item) => item.status === 'pending');
      if (hasPending && !job.cancelRequested) await sleep(TRANSFER_DELAY_MS);
    }
  } catch (error) {
    console.error(`[转存] 任务 ${job.id} 异常：${error?.message || error}`);
    for (const task of job.tasks) {
      if (task.status === 'pending' || task.status === 'running') {
        task.status = 'failed';
        task.message = `任务异常中断：${error?.message || error}`;
        task.finishedAt = isoNow();
      }
    }
  } finally {
    for (const task of job.tasks) {
      if (task.status === 'pending') {
        task.status = 'cancelled';
        task.message = '任务已取消';
        task.finishedAt = isoNow();
      }
    }
    job.status = job.cancelRequested ? 'cancelled' : 'done';
    job.finishedAt = isoNow();
    if (activeJob === job) activeJob = null;
    const counts = taskCounts(job.tasks);
    console.log(
      `[转存] 任务 ${job.id} 结束：成功 ${counts.success}，失败 ${counts.failed}，取消 ${counts.cancelled}`,
    );
  }
}

// ---------- HTTP 辅助 ----------

function readJsonBody(req, limit = MAX_JSON_BODY) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new HttpError(413, 'BODY_TOO_LARGE', '请求内容过大'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (!size) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new HttpError(400, 'BAD_JSON', '请求体不是合法 JSON'));
      }
    });
    req.on('error', (error) => reject(error));
  });
}

function sendJson(req, res, status, payload, extraHeaders = {}) {
  const json = JSON.stringify(payload);
  let body = Buffer.from(json, 'utf8');
  const headers = {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  };
  if (body.length > 1024 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) {
    body = zlib.gzipSync(body);
    headers['content-encoding'] = 'gzip';
    headers.vary = 'Accept-Encoding';
  }
  headers['content-length'] = String(body.length);
  res.writeHead(status, headers);
  res.end(body);
}

function sendError(req, res, status, code, message) {
  sendJson(req, res, status, { error: code, message });
}

function respondKnownError(req, res, error) {
  if (error instanceof HttpError) {
    sendError(req, res, error.status, error.code, error.message);
    return true;
  }
  if (error instanceof BaiduError) {
    if (error.code === 'AUTH') {
      baiduAccount = null;
      sendError(req, res, 401, 'BAIDU_COOKIE_EXPIRED', error.message);
      return true;
    }
    const statusMap = {
      BAD_COOKIE: 400,
      INVALID_TARGET: 400,
      INVALID_DIR: 400,
      INVALID_LINK: 400,
      BAD_PWD: 400,
      ALREADY_EXISTS: 409,
      DIR_ERROR: 404,
      NOT_CONNECTED: 401,
    };
    sendError(
      req,
      res,
      statusMap[error.code] || 502,
      error.code || 'BAIDU_API',
      error.message,
    );
    return true;
  }
  if (error instanceof UpstreamError) {
    sendError(
      req,
      res,
      502,
      error.code === 'NETWORK' ? 'NETWORK' : 'UPSTREAM',
      error.message,
    );
    return true;
  }
  return false;
}

function requireBaidu() {
  if (!baiduAccount) {
    throw new HttpError(
      401,
      'BAIDU_NOT_CONNECTED',
      '请先连接百度网盘：点击页面右上角「连接百度网盘」并粘贴 Cookie',
    );
  }
  return baiduAccount;
}

// ---------- API 路由 ----------

async function handleApi(req, res, url) {
  const method = (req.method || 'GET').toUpperCase();
  const pathname = url.pathname;

  // 本地服务的简单来源校验：默认仅允许回环地址，且拒绝跨站写请求。
  const hostHeader = String(req.headers.host || '').toLowerCase();
  const hostName = hostHeader.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  const loopbackOnly = ['127.0.0.1', 'localhost', '::1'].includes(HOST);
  if (loopbackOnly && !['127.0.0.1', 'localhost', '::1'].includes(hostName)) {
    sendError(req, res, 403, 'INVALID_HOST', '请通过 127.0.0.1 或 localhost 访问本页面');
    return;
  }
  const originHeader = req.headers.origin;
  if (originHeader) {
    let originHost = '';
    try {
      originHost = new URL(originHeader).host.toLowerCase();
    } catch {
      originHost = '';
    }
    if (!originHost || originHost !== hostHeader) {
      sendError(req, res, 403, 'INVALID_ORIGIN', '拒绝跨站请求');
      return;
    }
  }

  if (method === 'GET' && pathname === '/api/status') {
    sendJson(req, res, 200, {
      data: data
        ? {
            total: data.meta.total,
            itemCount: data.items.length,
            withBaidu: data.meta.withBaidu,
            fetchedAt: data.meta.fetchedAt,
            sourceTitle: data.meta.sourceTitle,
          }
        : null,
      refresh: publicRefresh(),
      baidu: baiduAccount ? { connected: true, uk: baiduAccount.uk } : { connected: false },
      transfer: { activeJobId: activeJob ? activeJob.id : null },
    });
    return;
  }

  if (method === 'GET' && pathname === '/api/items') {
    if (!data) {
      sendJson(req, res, 503, {
        error: 'DATA_NOT_READY',
        message: '正在从飞书同步资源清单，请稍候…',
        refresh: publicRefresh(),
      });
      return;
    }
    sendJson(req, res, 200, { meta: data.meta, items: data.items });
    return;
  }

  if (method === 'POST' && pathname === '/api/refresh') {
    startRefresh();
    sendJson(req, res, 202, { refresh: publicRefresh() });
    return;
  }

  if (method === 'POST' && pathname === '/api/baidu/login') {
    const body = await readJsonBody(req);
    const cookie = typeof body?.cookie === 'string' ? body.cookie.trim() : '';
    if (!cookie) {
      throw new HttpError(400, 'MISSING_COOKIE', '请粘贴从百度网盘网页版复制的 Cookie');
    }
    if (cookie.length > 20000) {
      throw new HttpError(400, 'COOKIE_TOO_LARGE', 'Cookie 内容过长，请确认粘贴的是单行 Cookie 请求头');
    }
    const account = await connectBaidu(cookie);
    baiduAccount = account;
    console.log(`[百度] 已连接账号 uk=${account.uk || '未知'}`);
    sendJson(req, res, 200, { connected: true, uk: account.uk });
    return;
  }

  if (method === 'POST' && pathname === '/api/baidu/logout') {
    baiduAccount = null;
    sendJson(req, res, 200, { connected: false });
    return;
  }

  if (method === 'GET' && pathname === '/api/baidu/dirs') {
    const account = requireBaidu();
    const dir = url.searchParams.get('dir') || '/';
    const result = await listDirectories(account, dir);
    sendJson(req, res, 200, result);
    return;
  }

  if (method === 'POST' && pathname === '/api/baidu/mkdir') {
    const account = requireBaidu();
    const body = await readJsonBody(req);
    const result = await createDirectory(account, body?.path);
    sendJson(req, res, 200, { ok: true, ...result });
    return;
  }

  if (method === 'POST' && pathname === '/api/transfer') {
    const account = requireBaidu();
    const body = await readJsonBody(req);
    if (!data) {
      throw new HttpError(503, 'DATA_NOT_READY', '清单数据尚未同步完成，请稍后再试');
    }
    let targetDir;
    try {
      targetDir = normalizeTargetDir(body?.targetDir);
    } catch (error) {
      if (error instanceof BaiduError) {
        throw new HttpError(400, 'INVALID_TARGET', error.message);
      }
      throw error;
    }
    const rawIds = Array.isArray(body?.ids) ? body.ids : [];
    const seenItems = new Set();
    const tasks = [];
    for (const rawId of rawIds) {
      const id = String(rawId);
      if (seenItems.has(id)) continue;
      seenItems.add(id);
      const item = itemById.get(id);
      if (!item) continue;
      for (const link of item.baidu) {
        tasks.push({
          id: `t${tasks.length + 1}`,
          itemId: item.id,
          title: item.title,
          url: link.url,
          shareKey: link.shareKey,
          pwd: link.pwd || '',
          status: 'pending',
          message: '等待中',
          savedPaths: [],
          errorCode: null,
          dedupOf: null,
          startedAt: null,
          finishedAt: null,
        });
      }
    }
    if (tasks.length === 0) {
      throw new HttpError(400, 'NO_TRANSFERABLE', '所选条目中没有可转存的百度网盘链接');
    }
    if (tasks.length > MAX_TASKS_PER_JOB) {
      throw new HttpError(
        400,
        'TOO_MANY',
        `单次最多转存 ${MAX_TASKS_PER_JOB} 个链接，请分批选择`,
      );
    }
    if (activeJob || transferStarting) {
      throw new HttpError(
        409,
        'TRANSFER_BUSY',
        '已有转存任务正在运行，请等待完成或取消后再试',
      );
    }

    transferStarting = true;
    try {
      try {
        await ensureDirectory(account, targetDir);
      } catch (error) {
        if (error instanceof BaiduError && error.code === 'DIR_ERROR') {
          throw new HttpError(400, 'TARGET_NOT_FOUND', error.message);
        }
        throw error;
      }
      const job = {
        id: newJobId(),
        targetDir,
        status: 'running',
        createdAt: isoNow(),
        startedAt: null,
        finishedAt: null,
        cancelRequested: false,
        tasks,
      };
      jobs.set(job.id, job);
      activeJob = job;
      pruneJobs();
      setImmediate(() => {
        runJob(job, account).catch((error) => {
          console.error(`[转存] 任务 ${job.id} 执行器异常：${error?.message || error}`);
        });
      });
      sendJson(req, res, 202, { job: serializeJob(job) });
    } finally {
      transferStarting = false;
    }
    return;
  }

  const jobMatch = pathname.match(/^\/api\/transfer\/jobs\/([a-z0-9]+)(\/cancel)?$/);
  if (jobMatch) {
    const job = jobs.get(jobMatch[1]);
    if (!job) throw new HttpError(404, 'JOB_NOT_FOUND', '转存任务不存在或服务已重启');
    if (jobMatch[2]) {
      if (method !== 'POST') throw new HttpError(405, 'METHOD_NOT_ALLOWED', '请求方法不支持');
      if (job.status === 'running') job.cancelRequested = true;
      sendJson(req, res, 200, { job: serializeJob(job) });
      return;
    }
    if (method !== 'GET') throw new HttpError(405, 'METHOD_NOT_ALLOWED', '请求方法不支持');
    sendJson(req, res, 200, { job: serializeJob(job) });
    return;
  }

  throw new HttpError(404, 'NOT_FOUND', '接口不存在');
}

// ---------- 静态文件 ----------

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    decoded = '';
  }
  const relative = decoded === '/' ? '/index.html' : decoded;
  const filePath = path.resolve(PUBLIC_DIR, `.${relative}`);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  let content;
  try {
    const stat = await fs.stat(filePath);
    if (!stat.isFile()) throw new Error('not a file');
    content = await fs.readFile(filePath);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const headers = {
    'content-type': MIME_TYPES[ext] || 'application/octet-stream',
    'cache-control': 'no-cache',
    'x-content-type-options': 'nosniff',
    'referrer-policy': 'no-referrer',
    'x-frame-options': 'DENY',
    'content-security-policy':
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  };
  let body = content;
  if (
    body.length > 1024 &&
    /\b(gzip)\b/.test(String(req.headers['accept-encoding'] || '')) &&
    /^(text|application|image\/svg)/.test(headers['content-type'])
  ) {
    body = zlib.gzipSync(body);
    headers['content-encoding'] = 'gzip';
    headers.vary = 'Accept-Encoding';
  }
  headers['content-length'] = String(body.length);
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : body);
}

// ---------- 服务器 ----------

const server = http.createServer(async (req, res) => {
  let url;
  try {
    url = new URL(req.url || '/', 'http://127.0.0.1');
  } catch {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Bad Request');
    return;
  }
  try {
    if (url.pathname.startsWith('/api/')) {
      await handleApi(req, res, url);
    } else {
      await serveStatic(req, res, url.pathname);
    }
  } catch (error) {
    if (!res.headersSent) {
      if (url.pathname.startsWith('/api/') && respondKnownError(req, res, error)) return;
      console.error('[server] 未处理错误：', error?.stack || error);
      if (url.pathname.startsWith('/api/')) {
        sendError(req, res, 500, 'INTERNAL_ERROR', '服务器内部错误');
      } else {
        res.writeHead(500, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Internal Server Error');
      }
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

async function main() {
  data = await readDataFile();
  if (data) {
    indexItems();
    console.log(
      `[数据] 已加载缓存 ${data.items.length} 条（抓取时间 ${new Date(data.meta.fetchedAt).toLocaleString('zh-CN')}）`,
    );
    const ageMs = Date.now() - Date.parse(data.meta.fetchedAt);
    if (MAX_AGE_HOURS > 0 && Number.isFinite(ageMs) && ageMs > MAX_AGE_HOURS * 3600 * 1000) {
      console.log(`[数据] 缓存已超过 ${MAX_AGE_HOURS} 小时，后台刷新中…`);
      startRefresh();
    }
  } else {
    console.log('[数据] 未找到可用缓存，开始从飞书同步…');
    startRefresh();
  }

  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(
        `端口 ${PORT} 已被占用。可换端口启动：PORT=3927 npm start（当前数据文件：${DATA_FILE}）`,
      );
    } else {
      console.error(`服务启动失败：${error.message}`);
    }
    process.exitCode = 1;
  });
  server.listen(PORT, HOST, () => {
    const displayHost = HOST === '0.0.0.0' || HOST === '::' ? '127.0.0.1' : HOST;
    console.log(`\n页面已启动：http://${displayHost}:${PORT}`);
    if (HOST !== '127.0.0.1' && HOST !== 'localhost' && HOST !== '::1') {
      console.log('注意：当前监听地址不是本机回环地址；该服务会代理百度网盘 Cookie，请勿暴露给不可信网络。');
    }
    console.log('使用方式：浏览器打开上面的地址 → 连接百度网盘（粘贴 Cookie）→ 选择目录 → 勾选资源并开始转存。\n');
  });
}

main().catch((error) => {
  console.error(`启动失败：${error?.stack || error}`);
  process.exitCode = 1;
});
