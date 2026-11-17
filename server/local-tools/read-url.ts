import http from 'node:http';
import https from 'node:https';
import { convert } from 'html-to-text';
import {
  authorizeUrl,
  parseUrl,
  LocalReadError,
  resolveTarget,
  type Address,
  type Grant,
  type ResolveHost,
} from './policy';

export const MAX_BYTES = 1024 * 1024;
export const MAX_TEXT = 24000;
interface Page {
  status: number;
  location?: string;
  type: string;
  body: Buffer;
}
export type ReadPage = (url: URL, addresses: Address[], signal: AbortSignal) => Promise<Page>;

export const readPage: ReadPage = (url, addresses, signal) =>
  new Promise((resolve, reject) => {
    // Pin the validated DNS result to the connection. Keep the original hostname for Host/TLS.
    const request = (url.protocol === 'https:' ? https : http).request(
      url,
      {
        method: 'GET',
        signal,
        agent: false,

        lookup: (_hostname, options, callback) => {
          if (options.all) callback(null, addresses);
          else callback(null, addresses[0].address, addresses[0].family);
        },
        headers: {
          Accept: 'text/html, text/plain, application/json, application/xml',
          'Accept-Encoding': 'identity',
          'User-Agent': 'A2UI-Chat-LocalReader/1.0',
        },
        maxHeaderSize: 16384,
      },
      (response) => {
        const status = response.statusCode ?? 0;
        const type = response.headers['content-type'] ?? '';
        if ([301, 302, 303, 307, 308].includes(status)) {
          resolve({ status, location: response.headers.location, type, body: Buffer.alloc(0) });
          response.destroy();
          return;
        }
        if (status < 200 || status >= 300) {
          reject(new LocalReadError(`目标返回 HTTP ${status}。登录状态不会自动传递。`));
          response.destroy();
          return;
        }
        if (
          !/^(text\/(?:html|plain|markdown|xml)|application\/(?:json|xml|[\w.-]+\+json|xhtml\+xml))(?:\s*;|$)/i.test(
            type,
          )
        ) {
          reject(new LocalReadError('仅支持 HTML、纯文本、Markdown、JSON 和 XML 响应。'));
          response.destroy();
          return;
        }
        if (
          response.headers['content-encoding'] &&
          response.headers['content-encoding'] !== 'identity'
        ) {
          reject(new LocalReadError('目标未提供未压缩响应，无法安全读取。'));
          response.destroy();
          return;
        }
        if (Number(response.headers['content-length']) > MAX_BYTES) {
          reject(new LocalReadError('响应超过 1 MiB 上限。'));
          response.destroy();
          return;
        }
        const buffers: Buffer[] = [];
        let size = 0;
        response.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > MAX_BYTES) {
            reject(new LocalReadError('响应超过 1 MiB 上限。'));
            response.destroy();
            return;
          }
          buffers.push(chunk);
        });
        response.on('end', () => resolve({ status, type, body: Buffer.concat(buffers) }));
        response.on('error', reject);
        response.on('aborted', () => reject(new LocalReadError('目标响应中断。')));
      },
    );
    request.on('error', reject);
    request.end();
  });

export interface LocalPage {
  warnings?: string[];
  url: string;
  text: string;
  truncated: boolean;
  status: number;
}
export async function readLocalUrl(
  value: string,
  options: {
    grants: Grant[];
    appPort: number;
    signal: AbortSignal;
    resolve?: ResolveHost;
    request?: ReadPage;
    timeoutMs?: number;
    authorize?: (url: URL, signal: AbortSignal) => Promise<void>;
  },
): Promise<LocalPage> {
  let url = parseUrl(value);
  let signal = options.signal;
  try {
    for (let redirects = 0; redirects <= 3; redirects++) {
      // Validate before asking, then re-resolve after approval to pin a fresh, checked address.
      signal = AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs ?? 10000)]);
      let addresses = await resolveTarget(url, options.appPort, signal, options.resolve);
      if (options.authorize) {
        signal = options.signal;
        await options.authorize(url, options.signal);
        signal = AbortSignal.any([options.signal, AbortSignal.timeout(options.timeoutMs ?? 10000)]);
        addresses = await resolveTarget(url, options.appPort, signal, options.resolve);
      } else authorizeUrl(url.href, options.grants);
      const page = await (options.request ?? readPage)(url, addresses, signal);
      if ([301, 302, 303, 307, 308].includes(page.status)) {
        if (!page.location || redirects === 3)
          throw new LocalReadError('重定向次数过多或缺少目标地址。');
        url = parseUrl(new URL(page.location, url).href);
        continue;
      }
      const charset = /charset\s*=\s*["']?([^;\s"']+)/i.exec(page.type)?.[1] ?? 'utf-8';
      const decoded = new TextDecoder(charset).decode(page.body);
      const text = /html/i.test(page.type)
        ? convert(decoded, {
            wordwrap: false,
            selectors: [
              { selector: 'img', format: 'skip' },
              { selector: 'script', format: 'skip' },
              { selector: 'style', format: 'skip' },
            ],
          })
        : decoded;
      return {
        url: url.href,
        warnings:
          /html/i.test(page.type) && /<script\b/i.test(decoded) && text.trim().length < 200
            ? ['HTTP 只读到少量页面文字，可能是 SPA 外壳；需要 read_browser_page 执行脚本后读取。']
            : [],
        text: text.slice(0, MAX_TEXT),
        truncated: text.length > MAX_TEXT,
        status: page.status,
      };
    }
    throw new LocalReadError('无法完成网页读取。');
  } catch (error) {
    if (options.signal.aborted) throw options.signal.reason;
    if (signal.aborted) throw new LocalReadError('本机读取超时（10 秒）。');
    if (error instanceof LocalReadError) throw error;
    throw new LocalReadError('本机无法读取目标，请检查服务、网络、证书和响应编码。');
  }
}
