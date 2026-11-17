import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { chromium, type Browser, type Page, type Route } from 'playwright';
import { setTimeout as delay } from 'node:timers/promises';
import { LocalReadError, parseUrl, resolveTarget, type ResolveHost } from './policy';
import { fetchBrowserResource } from './browser-transport';
import { MAX_TEXT, type LocalPage } from './read-url';

export type AuthorizeBrowser = (url: URL, signal: AbortSignal) => Promise<void>;
export interface BrowserPage extends LocalPage {
  warnings: string[];
}
let activeReads = 0;

// Hash routes are client-side SPA state; never send the fragment in the HTTP request.
export function parseBrowserUrl(value: string): URL {
  const withoutHash = value.split('#', 1)[0];
  const url = parseUrl(withoutHash);
  url.hash = new URL(value).hash;
  return url;
}

export async function readBrowserUrl(
  value: string,
  options: {
    appPort: number;
    signal: AbortSignal;
    authorize: AuthorizeBrowser;
    executablePath?: string;
    resolve?: ResolveHost;
  },
): Promise<BrowserPage> {
  const target = parseBrowserUrl(value);
  await resolveTarget(
    target,
    options.appPort,
    AbortSignal.any([options.signal, AbortSignal.timeout(10000)]),
    options.resolve,
  );
  await options.authorize(target, options.signal);
  options.signal.throwIfAborted();
  if (activeReads >= 2) throw new LocalReadError('本机浏览器正在处理其他读取，请稍后重试。');
  activeReads++;
  const lifetime = new AbortController();
  const signal = AbortSignal.any([options.signal, lifetime.signal]);
  const timer = setTimeout(
    () => lifetime.abort(new LocalReadError('浏览器读取超时（3 分钟，包含后续授权等待）。')),
    180000,
  );
  let browser: Browser | undefined;
  let denyProxy: Server | undefined;
  const close = () => {
    void browser?.close().catch(() => undefined);
  };
  signal.addEventListener('abort', close, { once: true });
  const warnings = new Set<string>();
  let pending = 0;
  let waiting = 0;
  let count = 0;
  let bytes = 0;
  let navigations = 0;
  let mainError = '';
  let mainPage: Page | undefined;
  const warn = (message: string) => {
    if (warnings.size < 20) warnings.add(message);
  };
  try {
    denyProxy = createServer((_request, response) => response.writeHead(403).end());
    denyProxy.on('connect', (_request, socket) =>
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'),
    );
    denyProxy.on('upgrade', (_request, socket) => socket.destroy());
    denyProxy.listen(0, '127.0.0.1');
    await once(denyProxy, 'listening');
    const proxyAddress = denyProxy.address();
    if (!proxyAddress || typeof proxyAddress === 'string')
      throw new LocalReadError('无法建立浏览器网络隔离。');
    const macChrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
    const executablePath =
      options.executablePath ??
      (!existsSync(chromium.executablePath()) &&
      process.platform === 'darwin' &&
      existsSync(macChrome)
        ? macChrome
        : undefined);
    browser = await chromium.launch({
      headless: true,
      chromiumSandbox: true,
      executablePath,
      timeout: 20000,
      // Fail closed if Chromium generates traffic outside our route handlers.
      proxy: { server: `http://127.0.0.1:${proxyAddress.port}`, bypass: '<-loopback>' },
      args: ['--disable-quic', '--force-webrtc-ip-handling-policy=disable_non_proxied_udp'],
    });
    signal.throwIfAborted();
    const context = await browser.newContext({
      serviceWorkers: 'block',
      acceptDownloads: false,
      permissions: [],
    });
    await context.routeWebSocket('**/*', (socket) => {
      warn('页面的 WebSocket 连接已阻止，实时数据可能不完整。');
      socket.close();
    });
    await context.addInitScript(() => {
      for (const name of ['RTCPeerConnection', 'webkitRTCPeerConnection', 'WebTransport']) {
        Object.defineProperty(globalThis, name, {
          value: undefined,
          configurable: false,
          writable: false,
        });
      }
    });
    await context.route('**/*', async (route: Route) => {
      const request = route.request();
      const main = request.isNavigationRequest() && request.frame() === mainPage?.mainFrame();
      pending++;
      try {
        signal.throwIfAborted();
        if (++count > 128) throw new LocalReadError('页面超过 128 个网络请求，已停止继续加载。');
        const method = request.method();
        if (method !== 'GET' && method !== 'HEAD')
          throw new LocalReadError(`已阻止 ${method} 请求；浏览器读取仅允许 GET/HEAD。`);
        if (main && ++navigations > 8) throw new LocalReadError('页面跳转次数过多。');
        // No popups, frames or downloads; reading concerns the main rendered page.
        if (request.isNavigationRequest() && !main)
          throw new LocalReadError('子页面和弹出窗口未加载。');
        if (['image', 'media', 'font'].includes(request.resourceType())) {
          await route.abort('blockedbyclient');
          return;
        }
        let url = parseBrowserUrl(request.url());
        url.hash = '';
        const initialOrigin = url.origin;
        const headers = request.headers();
        let resource;
        for (let redirects = 0; redirects <= 5; redirects++) {
          let networkSignal = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
          await resolveTarget(url, options.appPort, networkSignal, options.resolve);
          waiting++;
          try {
            await options.authorize(url, signal);
          } finally {
            waiting--;
          }
          networkSignal = AbortSignal.any([signal, AbortSignal.timeout(10000)]);
          const addresses = await resolveTarget(
            url,
            options.appPort,
            networkSignal,
            options.resolve,
          );
          resource = await fetchBrowserResource(
            url,
            addresses,
            method,
            headers,
            networkSignal,
            (size) => {
              bytes += size;
              if (bytes > 25 * 1024 * 1024) {
                const error = new LocalReadError('页面资源总量超过 25 MiB。');
                lifetime.abort(error);
                throw error;
              }
            },
          );
          if (![301, 302, 303, 307, 308].includes(resource.status)) break;
          if (redirects === 5 || !resource.headers.location)
            throw new LocalReadError('资源重定向次数过多或缺少目标地址。');
          const next = parseBrowserUrl(new URL(resource.headers.location, url).href);
          if (main) {
            await resolveTarget(
              next,
              options.appPort,
              AbortSignal.any([signal, AbortSignal.timeout(10000)]),
              options.resolve,
            );
            waiting++;
            try {
              await options.authorize(next, signal);
            } finally {
              waiting--;
            }
            // Chromium does not re-route HTTP redirect hops. A client navigation creates a new
            // intercepted request, preserves the destination origin and relative resource URLs.
            const destination = JSON.stringify(next.href).replace(/</g, '\\u003c');
            await route.fulfill({
              status: 200,
              contentType: 'text/html',
              body: `<!doctype html><script>addEventListener('DOMContentLoaded',()=>setTimeout(()=>location.replace(${destination}),0))</script>`,
            });
            return;
          }
          url = next;
          url.hash = '';
        }
        if (!resource) throw new LocalReadError('页面资源为空。');
        if (url.origin !== initialOrigin && ['fetch', 'xhr'].includes(request.resourceType())) {
          const allowedOrigin = resource.headers['access-control-allow-origin'];
          const pageOrigin = new URL(mainPage!.url()).origin;
          if (allowedOrigin !== '*' && allowedOrigin !== pageOrigin)
            throw new LocalReadError('跨源重定向接口未允许此页面读取（CORS）。');
        }
        if (resource.headers['content-disposition']?.toLowerCase().includes('attachment'))
          throw new LocalReadError('不允许下载文件。');
        if (main && resource.status >= 400)
          throw new LocalReadError(`页面返回 HTTP ${resource.status}；不会继承浏览器登录。`);
        if (!main && resource.status >= 400)
          warn(`部分资源返回 HTTP ${resource.status}，页面可能不完整。`);
        // Only bounded, authorized bytes are fulfilled; Chromium never receives an HTTP redirect.
        await route.fulfill({
          status: resource.status,
          headers: resource.headers,
          body: resource.body,
        });
      } catch (error) {
        const message =
          error instanceof LocalReadError
            ? error.message
            : '部分页面资源无法读取，可能受网络、证书或超时限制。';
        if (main) mainError = message;
        else warn(message);
        await route.abort('blockedbyclient').catch(() => undefined);
      } finally {
        pending--;
      }
    });
    const page = await context.newPage();
    mainPage = page;
    context.on('page', (popup) => {
      if (popup !== page) void popup.close().catch(() => undefined);
    });
    page.on('dialog', (dialog) => {
      void dialog.dismiss().catch(() => undefined);
    });
    page.on('download', (download) => {
      void download.cancel().catch(() => undefined);
    });
    page.on('pageerror', () => warn('页面脚本出现错误，渲染内容可能不完整。'));
    const response = await page.goto(target.href, { waitUntil: 'domcontentloaded', timeout: 0 });
    if (mainError) throw new LocalReadError(mainError);
    let text = '';
    let stable = 0;
    let elapsed = 0;
    // Wait for async API/DOM updates; never interpret a timed-out shell as a complete page.
    while (elapsed < 20000) {
      signal.throwIfAborted();
      const start = Date.now();
      await delay(250, undefined, { signal });
      if (waiting) continue;
      const next = await page
        .locator('body')
        .innerText({ timeout: 1000 })
        .catch(() => '');
      elapsed += Date.now() - start;
      stable = next === text && !pending ? stable + Date.now() - start : 0;
      text = next;
      if (elapsed >= 2000 && stable >= 1000 && text.trim()) break;
    }
    signal.throwIfAborted();
    if (mainError) throw new LocalReadError(mainError);
    if (elapsed >= 20000) warn('页面在 20 秒内未稳定，返回的是当前渲染快照。');
    if (!text.trim())
      throw new LocalReadError('页面渲染后没有可读取的正文；可能需要登录、交互或被阻止的接口。');
    return {
      url: parseBrowserUrl(page.url()).href,
      text: text.slice(0, MAX_TEXT),
      truncated: text.length > MAX_TEXT,
      status: response?.status() ?? 200,
      warnings: [...warnings],
    };
  } catch (error) {
    if (options.signal.aborted) throw options.signal.reason;
    if (lifetime.signal.aborted) throw lifetime.signal.reason;
    if (mainError) throw new LocalReadError(mainError);
    if (error instanceof LocalReadError) throw error;
    if (!browser)
      throw new LocalReadError(
        '无法启动本机浏览器。请运行 pnpm browser:install，或配置 BROWSER_EXECUTABLE_PATH 指向 Chrome/Chromium。',
      );
    throw new LocalReadError('浏览器无法完成读取，请检查页面、网络及证书。');
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', close);
    await browser?.close().catch(() => undefined);
    denyProxy?.closeAllConnections();
    denyProxy?.close();
    activeReads--;
  }
}
