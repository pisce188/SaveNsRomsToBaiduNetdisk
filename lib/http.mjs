// 带简易 CookieJar 的 HTTP 请求工具：全部使用 Node 内置 API，无第三方依赖。

export class UpstreamError extends Error {
  constructor(message, code = 'UPSTREAM') {
    super(message);
    this.name = 'UpstreamError';
    this.code = code;
  }
}

export class CookieJar {
  constructor(initial) {
    this.cookies = new Map();
    if (initial) {
      for (const [name, value] of initial) this.cookies.set(name, value);
    }
  }

  set(name, value) {
    if (!name) return;
    const text = value == null ? '' : String(value);
    if (text === '') this.cookies.delete(name);
    else this.cookies.set(name, text);
  }

  get(name) {
    return this.cookies.get(name);
  }

  has(name) {
    return this.cookies.has(name);
  }

  merge(setCookies) {
    for (const raw of setCookies || []) {
      const pair = String(raw).split(';', 1)[0];
      const idx = pair.indexOf('=');
      if (idx <= 0) continue;
      const name = pair.slice(0, idx).trim();
      const value = pair.slice(idx + 1).trim();
      if (name) this.set(name, value);
    }
  }

  header() {
    return [...this.cookies.entries()]
      .filter(([, value]) => value !== '')
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
  }

  toMap() {
    return new Map(this.cookies);
  }
}

function readSetCookies(response) {
  if (typeof response.headers.getSetCookie === 'function') {
    return response.headers.getSetCookie();
  }
  const raw = response.headers.get('set-cookie');
  return raw ? [raw] : [];
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function parseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

/**
 * 发送请求：手动处理重定向与 Set-Cookie，并把所有 Cookie 写进传入的 jar。
 * body 使用字符串；跨主机重定向由调用方自行确保安全（本项目仅访问固定上游）。
 */
export async function httpRequest(jar, url, options = {}) {
  const {
    method = 'GET',
    headers = {},
    body,
    timeoutMs = 20000,
    maxRedirects = 6,
  } = options;

  let currentUrl = url;
  let currentMethod = String(method).toUpperCase();
  let currentBody = body;
  const currentHeaders = { ...headers };

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const requestHeaders = new Headers(currentHeaders);
    if (jar) {
      const cookie = jar.header();
      if (cookie) requestHeaders.set('cookie', cookie);
    }

    let response;
    try {
      response = await fetch(currentUrl, {
        method: currentMethod,
        headers: requestHeaders,
        body: currentBody,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      const isTimeout = error?.name === 'TimeoutError' || error?.name === 'AbortError';
      const cause = error?.cause?.code || error?.cause?.message || error?.message || '未知错误';
      throw new UpstreamError(
        isTimeout ? `请求超时（${Math.round(timeoutMs / 1000)} 秒）` : `网络请求失败：${cause}`,
        'NETWORK',
      );
    }

    if (jar) jar.merge(readSetCookies(response));

    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (response.body) {
        try {
          await response.body.cancel();
        } catch {
          // 忽略取消读取响应体时的异常
        }
      }
      if (!location) {
        return { status: response.status, headers: response.headers, body: '', url: currentUrl };
      }
      if (hop === maxRedirects) {
        throw new UpstreamError('重定向次数过多', 'REDIRECT_LOOP');
      }
      const nextUrl = new URL(location, currentUrl).toString();
      const switchToGet =
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) &&
          currentMethod !== 'GET' &&
          currentMethod !== 'HEAD');
      if (switchToGet) {
        currentMethod = 'GET';
        currentBody = undefined;
        delete currentHeaders['content-type'];
        delete currentHeaders['Content-Type'];
      }
      currentUrl = nextUrl;
      continue;
    }

    const text = await response.text();
    return { status: response.status, headers: response.headers, body: text, url: currentUrl };
  }

  throw new UpstreamError('重定向次数过多', 'REDIRECT_LOOP');
}
