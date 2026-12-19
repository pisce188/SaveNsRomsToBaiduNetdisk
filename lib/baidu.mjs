// 百度网盘网页版接口：Cookie 校验、目录浏览/新建、分享链接转存。
// 转存流程与 2026-08 的 BaiduPCS-Go v4.0.2（internal/pcscommand/transfer.go、baidupcs/transfer.go）保持一致：
//   打开分享页取 loginstate（bdstoken / uk / share_uk / shareid）
//   → /share/verify 校验提取码并取得 BDCLND Cookie
//   → 再开分享页 → /share/list 取顶层 fs_id
//   → /share/transfer 提交 fsidlist + path

import { CookieJar, httpRequest, parseJson } from './http.mjs';
import { extractJsonObjectWithKey } from './html.mjs';

const PAN = 'https://pan.baidu.com';
export const SHARE_KEY_RE = /^1[0-9A-Za-z_-]{22}$/;
const PWD_RE = /^[0-9A-Za-z]{4}$/;

// 与 BaiduPCS-Go v4.0.2 相同的 UA 组合
const UA_NETDISK =
  'netdisk;P2SP;3.0.0.8;netdisk;11.12.3;ANG-AN00;android-android;10.0;JSbridge4.4.0;jointBridge;1.1.0;';
const UA_DEFAULT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_13_2) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/63.0.3239.132 Safari/537.36';
const UA_TRANSFER =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/76.0.3809.100 Safari/537.36';
const UA_WEB =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/114.0.0.0 Safari/537.36';

const WEB_HEADERS = {
  'user-agent': UA_WEB,
  accept: 'application/json, text/plain, */*',
  'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
  referer: `${PAN}/disk/main`,
};

const ERRNO_TEXT = {
  '-1': '链接错误、已失效或缺少提取码',
  '-4': '转存失败：登录信息无效，请重新获取 Cookie',
  '-6': '转存失败：登录校验失败，请在无痕窗口登录百度网盘后重新复制 Cookie',
  '-7': '转存失败：目标目录或文件名包含不允许的字符',
  '-8': '转存失败：目标目录中已有同名文件或文件夹',
  '-9': '提取码错误或分享链接已失效',
  '-10': '转存失败：网盘容量不足',
  '-12': '提取码错误，或链接访问次数过多',
  '-62': '链接访问次数过多，已被限制，请稍后再试或手动转存',
  '2': '转存失败：目标目录不存在',
  '4': '转存失败：目标目录中已存在同名文件',
  '12': '转存失败：转存文件数超过限制或存在同名文件',
  '20': '转存失败：网盘容量不足',
  '105': '分享链接不存在或已失效',
  '8001': '触发了百度验证，请稍后再试',
};

export class BaiduError extends Error {
  constructor(message, code = 'BAIDU') {
    super(message);
    this.name = 'BaiduError';
    this.code = code;
  }
}

function isAuthErrno(errno) {
  return errno === -4 || errno === -6;
}

function describeBaiduError(json, fallback = '百度接口返回错误') {
  const errno = Number(json?.errno);
  const mapped = ERRNO_TEXT[String(errno)];
  const raw = json?.msg || json?.errmsg || json?.show_msg || '';
  const text = mapped || (raw ? `${fallback}：${raw}` : fallback);
  return Number.isFinite(errno) ? `${text}（errno ${errno}）` : text;
}

/** 解析用户粘贴的 Cookie 整行（BDUSS=...; STOKEN=...; ...） */
export function parseCookieString(input) {
  let text = String(input ?? '').trim();
  if (!text) return new Map();
  text = text.replace(/^cookie\s*:\s*/i, '').trim();
  if (
    (text.startsWith('"') && text.endsWith('"')) ||
    (text.startsWith("'") && text.endsWith("'"))
  ) {
    text = text.slice(1, -1);
  }
  const map = new Map();
  for (const part of text.split(/;\s*|\r?\n/)) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const name = part.slice(0, idx).trim();
    const value = part.slice(idx + 1).trim();
    if (name && !/\s/.test(name)) map.set(name, value);
  }
  return map;
}

/** 浏览网盘目录用：容错地整理成 /a/b 形式，仅拒绝 . / .. 与控制字符。 */
export function normalizeBrowsePath(input) {
  let value = String(input ?? '').trim().replace(/\\/g, '/');
  if (!value) return '/';
  if (!value.startsWith('/')) value = `/${value}`;
  const segments = value.split('/').filter(Boolean);
  for (const segment of segments) {
    if (segment === '.' || segment === '..' || /[\u0000-\u001f]/.test(segment)) {
      throw new BaiduError('目录路径不合法', 'INVALID_DIR');
    }
  }
  return `/${segments.join('/')}`;
}

/** 转存目标目录：规范化并校验百度网盘不允许的字符。 */
export function normalizeTargetDir(input) {
  if (typeof input !== 'string' || !input.trim()) {
    throw new BaiduError('请先选择或填写转存目标目录', 'INVALID_TARGET');
  }
  let value = input.trim().replace(/\\/g, '/');
  if (!value.startsWith('/')) value = `/${value}`;
  const segments = value.split('/').filter(Boolean);
  for (const segment of segments) {
    if (segment === '.' || segment === '..') {
      throw new BaiduError('目标目录不能包含 . 或 ..', 'INVALID_TARGET');
    }
    if (/[<>|*?:"\u0000-\u001f]/.test(segment)) {
      throw new BaiduError('目标目录名包含百度网盘不允许的字符：< > | * ? : "', 'INVALID_TARGET');
    }
    if (segment.length > 200) {
      throw new BaiduError('目标目录名过长', 'INVALID_TARGET');
    }
  }
  return `/${segments.join('/')}`;
}

export class BaiduAccount {
  constructor({ cookies, jar, bdstoken, uk }) {
    this.cookies = cookies; // Map，含用户粘贴的全部 Cookie（含 BDUSS / STOKEN）
    this.jar = jar; // 用于网页版 API 的会话 jar（可能累积少量新 Cookie）
    this.bdstoken = bdstoken;
    this.uk = uk || '';
    this.connectedAt = Date.now();
  }

  freshJar() {
    return new CookieJar(this.cookies);
  }
}

/** 校验 Cookie 并建立百度网盘会话。只保存在当前 Node 进程内存中。 */
export async function connectBaidu(cookieText) {
  const cookies = parseCookieString(cookieText);
  if (!cookies.get('BDUSS')) {
    throw new BaiduError(
      'Cookie 中缺少 BDUSS。请从 pan.baidu.com/disk/main 的 main 请求复制完整 Cookie 请求头。',
      'BAD_COOKIE',
    );
  }
  if (!cookies.get('STOKEN')) {
    throw new BaiduError(
      'Cookie 中缺少 STOKEN。请从 pan.baidu.com/disk/main 的 main 请求复制完整 Cookie 请求头。',
      'BAD_COOKIE',
    );
  }

  const jar = new CookieJar(cookies);
  const query = new URLSearchParams({
    clienttype: '0',
    app_id: '38824127',
    web: '1',
    fields: '["bdstoken","token","uk","isdocuser","servertime"]',
  });
  const response = await httpRequest(jar, `${PAN}/api/gettemplatevariable?${query}`, {
    headers: WEB_HEADERS,
    timeoutMs: 20000,
  });
  const json = parseJson(response.body);
  if (!json) {
    throw new BaiduError(
      `验证 Cookie 失败：百度接口返回异常（HTTP ${response.status}），请稍后再试`,
      'BAIDU_API',
    );
  }
  if (Number(json.errno) !== 0) {
    throw new BaiduError(
      `Cookie 无效或已过期（errno ${Number(json.errno)}），请从 pan.baidu.com/disk/main 的 main 请求重新复制完整 Cookie`,
      'BAD_COOKIE',
    );
  }
  const result = json.result || {};
  if (!result.bdstoken) {
    throw new BaiduError(
      'Cookie 无效或已过期：未取得 bdstoken，请重新从 pan.baidu.com/disk/main 的 main 请求复制完整 Cookie',
      'BAD_COOKIE',
    );
  }
  return new BaiduAccount({
    cookies: jar.toMap(),
    jar,
    bdstoken: String(result.bdstoken),
    uk: result.uk != null ? String(result.uk) : '',
  });
}

function listQuery(dir, page, num, bdstoken) {
  return new URLSearchParams({
    order: 'time',
    desc: '1',
    showempty: '0',
    web: '1',
    page: String(page),
    num: String(num),
    dir,
    bdstoken,
  });
}

/** 浏览目录下的子目录（用于目录选择器）。 */
export async function listDirectories(account, rawDir) {
  const dir = normalizeBrowsePath(rawDir);
  const pageSize = 1000;
  const dirs = [];
  for (let page = 1; page <= 20; page += 1) {
    const response = await httpRequest(
      account.jar,
      `${PAN}/api/list?${listQuery(dir, page, pageSize, account.bdstoken)}`,
      { headers: WEB_HEADERS, timeoutMs: 25000 },
    );
    const json = parseJson(response.body);
    if (!json) {
      throw new BaiduError(`读取目录失败：百度接口返回异常（HTTP ${response.status}）`, 'BAIDU_API');
    }
    if (json.errno !== 0) {
      const errno = Number(json.errno);
      throw new BaiduError(
        describeBaiduError(json, '读取目录失败'),
        isAuthErrno(errno) ? 'AUTH' : 'DIR_ERROR',
      );
    }
    const list = Array.isArray(json.list) ? json.list : [];
    for (const entry of list) {
      if (Number(entry?.isdir) !== 1) continue;
      const name = String(entry?.server_filename ?? entry?.filename ?? '');
      if (!name || name.includes('/')) continue;
      dirs.push({ name, path: `${dir === '/' ? '' : dir}/${name}` });
    }
    if (list.length < pageSize) break;
  }
  dirs.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  return { path: dir, dirs };
}

/** 轻量确认一个目录是否存在且可读（启动批量转存前调用）。 */
export async function ensureDirectory(account, rawDir) {
  const dir = normalizeBrowsePath(rawDir);
  const response = await httpRequest(
    account.jar,
    `${PAN}/api/list?${listQuery(dir, 1, 1, account.bdstoken)}`,
    { headers: WEB_HEADERS, timeoutMs: 20000 },
  );
  const json = parseJson(response.body);
  if (!json) {
    throw new BaiduError(`检查目标目录失败：百度接口返回异常（HTTP ${response.status}）`, 'BAIDU_API');
  }
  if (json.errno !== 0) {
    const errno = Number(json.errno);
    if (isAuthErrno(errno)) {
      throw new BaiduError(describeBaiduError(json, '登录状态已失效'), 'AUTH');
    }
    throw new BaiduError(
      `目标目录不存在或无法访问：${describeBaiduError(json, '读取目录失败')}`,
      'DIR_ERROR',
    );
  }
  return dir;
}

/** 新建文件夹。 */
export async function createDirectory(account, rawDir) {
  const dir = normalizeTargetDir(rawDir);
  if (dir === '/') {
    throw new BaiduError('不能新建根目录', 'INVALID_TARGET');
  }
  const query = new URLSearchParams({ a: 'commit', bdstoken: account.bdstoken });
  const body = new URLSearchParams({ path: dir, isdir: '1', block_list: '[]' });
  const response = await httpRequest(account.jar, `${PAN}/api/create?${query}`, {
    method: 'POST',
    headers: {
      ...WEB_HEADERS,
      'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
    },
    body: body.toString(),
    timeoutMs: 25000,
  });
  const json = parseJson(response.body);
  if (!json) {
    throw new BaiduError(`新建文件夹失败：百度接口返回异常（HTTP ${response.status}）`, 'BAIDU_API');
  }
  if (json.errno !== 0) {
    const errno = Number(json.errno);
    if (errno === -8) {
      throw new BaiduError('同名文件夹已存在，请直接在列表中进入它', 'ALREADY_EXISTS');
    }
    throw new BaiduError(
      describeBaiduError(json, '新建文件夹失败'),
      isAuthErrno(errno) ? 'AUTH' : 'MKDIR_FAILED',
    );
  }
  return { path: dir };
}

async function openSharePage(jar, shareKey, { first, referer } = {}) {
  const headers = {
    'user-agent': UA_NETDISK,
    referer: first ? `${PAN}/disk/home` : `${PAN}/share/init?surl=${shareKey.slice(1)}`,
    accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
    'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
  };
  const response = await httpRequest(jar, `${PAN}/s/${shareKey}`, {
    headers,
    timeoutMs: 25000,
  });
  const body = response.body || '';
  if (response.status >= 400) {
    throw new BaiduError(`打开分享页失败（HTTP ${response.status}）`, 'SHARE_PAGE');
  }
  if (/platform-non-found/.test(body)) {
    throw new BaiduError('分享链接已失效或不存在', 'SHARE_INVALID');
  }
  if (/error-404/.test(body)) {
    throw new BaiduError('分享链接页面不存在', 'SHARE_INVALID');
  }
  const data = extractJsonObjectWithKey(body, 'loginstate');
  if (!data) {
    throw new BaiduError(
      '无法读取分享页信息，请确认 Cookie 中包含有效的 BDUSS 与 STOKEN（可从 pan.baidu.com/disk/main 的 main 请求重新复制）',
      'AUTH',
    );
  }
  const tokens = {
    bdstoken: String(data.bdstoken ?? ''),
    uk: String(data.uk ?? ''),
    share_uk: String(data.share_uk ?? ''),
    shareid: String(data.shareid ?? ''),
  };
  if (!tokens.bdstoken || !tokens.share_uk || !tokens.shareid) {
    throw new BaiduError(
      '分享页未返回完整登录态（可能需要重新填写 Cookie 中的 STOKEN）',
      'AUTH',
    );
  }
  return tokens;
}

async function verifySharePassword(jar, tokens, shareKey, pwd) {
  const query = new URLSearchParams({
    shareid: tokens.shareid,
    time: String(Date.now()),
    clienttype: '1',
    uk: tokens.share_uk,
  });
  const body = new URLSearchParams({
    pwd,
    vcode: 'null',
    vcode_str: 'null',
    bdstoken: tokens.bdstoken,
  });
  const response = await httpRequest(jar, `${PAN}/share/verify?${query}`, {
    method: 'POST',
    headers: {
      'user-agent': UA_DEFAULT,
      'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
      referer: `${PAN}/s/${shareKey}`,
    },
    body: body.toString(),
    timeoutMs: 20000,
  });
  const json = parseJson(response.body);
  if (!json) {
    throw new BaiduError(`校验提取码失败：百度接口返回异常（HTTP ${response.status}）`, 'BAIDU_API');
  }
  const errno = Number(json.errno);
  if (errno !== 0) {
    if (errno === -9 || errno === -12 || errno === 12) {
      throw new BaiduError(`提取码错误（errno ${errno}）`, 'BAD_PWD');
    }
    if (errno === 8001) {
      throw new BaiduError('触发百度验证，请稍后再试（errno 8001）', 'RISK');
    }
    if (isAuthErrno(errno)) {
      throw new BaiduError(describeBaiduError(json, '校验提取码失败'), 'AUTH');
    }
    throw new BaiduError(describeBaiduError(json, '校验提取码失败'), 'VERIFY_FAILED');
  }
  if (!json.randsk && !jar.get('BDCLND')) {
    throw new BaiduError('提取码校验未返回访问凭据（randsk），请稍后重试', 'VERIFY_FAILED');
  }
}

async function listShareEntries(jar, tokens, shareKey) {
  const query = new URLSearchParams({
    bdstoken: tokens.bdstoken,
    root: '1',
    web: '5',
    app_id: '250528',
    shorturl: shareKey.slice(1),
    channel: 'chunlei',
  });
  const response = await httpRequest(jar, `${PAN}/share/list?${query}`, {
    headers: {
      'user-agent': UA_DEFAULT,
      'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
    },
    timeoutMs: 25000,
  });
  const json = parseJson(response.body);
  if (!json) {
    throw new BaiduError(`读取分享文件列表失败：百度接口返回异常（HTTP ${response.status}）`, 'BAIDU_API');
  }
  const errno = Number(json.errno);
  if (errno !== 0) {
    if (errno === 8001) {
      throw new BaiduError('触发百度验证，请稍后再试（errno 8001）', 'RISK');
    }
    throw new BaiduError(
      describeBaiduError(json, '读取分享文件列表失败'),
      isAuthErrno(errno) ? 'AUTH' : 'SHARE_LIST',
    );
  }
  const list = Array.isArray(json.list) ? json.list : [];
  const fsIds = list
    .map((entry) => entry?.fs_id)
    .filter((value) => value !== undefined && value !== null && String(value) !== '')
    .map(String);
  if (fsIds.length === 0) {
    throw new BaiduError('分享内容为空，或没有可转存的文件', 'EMPTY_SHARE');
  }
  return { fsIds, entries: list };
}

async function submitTransfer(jar, tokens, shareKey, fsIds, targetDir) {
  const query = new URLSearchParams({
    app_id: '250528',
    channel: 'chunlei',
    clienttype: '0',
    web: '1',
    shareid: tokens.shareid,
    from: tokens.share_uk,
    bdstoken: tokens.bdstoken,
  });
  const body = new URLSearchParams({
    fsidlist: `[${fsIds.join(',')}]`,
    path: targetDir,
  });
  const response = await httpRequest(jar, `${PAN}/share/transfer?${query}`, {
    method: 'POST',
    headers: {
      'user-agent': UA_TRANSFER,
      'content-type': 'application/x-www-form-urlencoded; charset=UTF-8',
      referer: `${PAN}/s/${shareKey}`,
    },
    body: body.toString(),
    timeoutMs: 45000,
  });
  const json = parseJson(response.body);
  if (!json) {
    throw new BaiduError(`转存接口返回异常（HTTP ${response.status}）`, 'TRANSFER');
  }
  const errno = Number(json.errno);
  if (errno !== 0) {
    let message;
    if (errno === 12) {
      const info = Array.isArray(json.info) ? json.info[0] : null;
      const inner = Number(info?.errno);
      const targetNums = Number(json.target_file_nums);
      const limit = Number(json.target_file_nums_limit);
      if (Number.isFinite(targetNums) && Number.isFinite(limit) && limit > 0 && targetNums > limit) {
        message = `转存文件数 ${targetNums} 超过当前账号单次上限 ${limit}`;
      } else if (inner === -30) {
        message = `目标目录中已有同名文件或文件夹${info?.path ? `：${info.path}` : ''}`;
      } else {
        message = `转存失败${inner ? `（细节错误码 ${inner}）` : ''}`;
      }
    } else if (errno === 4) {
      message = '目标目录中已存在同名文件或文件夹';
    } else if (errno === 2) {
      message = '目标目录不存在';
    } else if (errno === 20 || errno === -10) {
      message = '网盘容量不足';
    } else if (errno === 8001) {
      message = '触发百度验证，请稍后再试';
    } else {
      message = ERRNO_TEXT[String(errno)] || json.msg || json.show_msg || '转存失败';
    }
    throw new BaiduError(
      `${message}（errno ${Number.isFinite(errno) ? errno : '未知'}）`,
      isAuthErrno(errno) ? 'AUTH' : 'TRANSFER_FAILED',
    );
  }
  const info = Array.isArray(json.info) ? json.info : [];
  return {
    count: info.length || fsIds.length,
    savedPaths: info.map((entry) => entry?.path).filter((value) => typeof value === 'string' && value),
  };
}

/**
 * 转存一个分享链接的顶层全部内容到 targetDir。
 * @param {{account: BaiduAccount, shareKey: string, pwd?: string, targetDir: string}} params
 */
export async function transferShare({ account, shareKey, pwd = '', targetDir }) {
  if (!SHARE_KEY_RE.test(String(shareKey || ''))) {
    throw new BaiduError('分享链接格式不正确', 'INVALID_LINK');
  }
  const password = String(pwd || '').trim();
  if (password && !PWD_RE.test(password)) {
    throw new BaiduError('提取码格式不正确（应为 4 位字母或数字）', 'BAD_PWD');
  }
  const target = normalizeTargetDir(targetDir);
  if (!account || !(account instanceof BaiduAccount)) {
    throw new BaiduError('尚未连接百度网盘', 'AUTH');
  }

  const jar = account.freshJar();
  let tokens = await openSharePage(jar, shareKey, { first: true });
  if (password) {
    await verifySharePassword(jar, tokens, shareKey, password);
    tokens = await openSharePage(jar, shareKey, { first: false });
  }
  const { fsIds } = await listShareEntries(jar, tokens, shareKey);
  const result = await submitTransfer(jar, tokens, shareKey, fsIds, target);
  return { ...result, fileCount: fsIds.length, shareKey };
}
