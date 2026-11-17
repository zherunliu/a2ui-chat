import http from 'node:http';
import https from 'node:https';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import type { Readable } from 'node:stream';
import { LocalReadError, type Address } from './policy';

export const MAX_RESOURCE_BYTES = 5 * 1024 * 1024;
export interface BrowserResource {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
}

// The browser never connects directly. Node pins DNS, strips credentials and bounds decompression.
export function fetchBrowserResource(
  url: URL,
  addresses: Address[],
  method: 'GET' | 'HEAD',
  headers: Record<string, string>,
  signal: AbortSignal,
  consume: (bytes: number) => void = () => undefined,
): Promise<BrowserResource> {
  return new Promise((resolve, reject) => {
    const request = (url.protocol === 'https:' ? https : http).request(
      url,
      {
        method,
        signal,
        agent: false,
        maxHeaderSize: 16384,
        lookup: (_hostname, options, callback) => {
          if (options.all) callback(null, addresses);
          else callback(null, addresses[0].address, addresses[0].family);
        },
        headers: {
          Accept: headers.accept ?? '*/*',
          'Accept-Encoding': 'gzip, deflate, br',
          'User-Agent': 'A2UI-Chat-Browser/1.0',
          ...(headers.origin ? { Origin: headers.origin } : {}),
        },
      },
      (response) => {
        const status = response.statusCode ?? 502;
        const safeHeaders: Record<string, string> = {};
        for (const [name, value] of Object.entries(response.headers)) {
          if (
            value === undefined ||
            /^(set-cookie|content-length|content-encoding|transfer-encoding|connection|keep-alive|upgrade|proxy-authenticate|proxy-authorization|www-authenticate|alt-svc|refresh|report-to|nel)$/i.test(
              name,
            )
          )
            continue;
          safeHeaders[name] = Array.isArray(value) ? value.join(', ') : value;
        }
        const finish = (body: Buffer) => resolve({ status, headers: safeHeaders, body });
        if (method === 'HEAD' || [301, 302, 303, 307, 308].includes(status)) {
          finish(Buffer.alloc(0));
          response.destroy();
          return;
        }
        let decoded: Readable = response;
        const encoding = response.headers['content-encoding']?.toLowerCase();
        if (encoding && encoding !== 'identity') {
          const decoder =
            encoding === 'gzip'
              ? createGunzip()
              : encoding === 'br'
                ? createBrotliDecompress()
                : encoding === 'deflate'
                  ? createInflate()
                  : undefined;
          if (!decoder) {
            reject(new LocalReadError('浏览器资源使用不支持的压缩格式。'));
            response.destroy();
            return;
          }
          decoded = response.pipe(decoder);
        }
        const fail = (error: Error) => {
          reject(error);
          response.destroy();
          if (decoded !== response) decoded.destroy();
        };
        let wireBytes = 0;
        let size = 0;
        const buffers: Buffer[] = [];
        response.on('data', (chunk: Buffer) => {
          wireBytes += chunk.length;
          if (wireBytes > MAX_RESOURCE_BYTES)
            fail(new LocalReadError('单个浏览器资源超过 5 MiB。'));
        });
        response.on('error', fail);
        response.on('aborted', () => fail(new LocalReadError('浏览器资源响应中断。')));
        decoded.on('error', fail);
        decoded.on('data', (chunk: Buffer) => {
          try {
            consume(chunk.length);
          } catch (error) {
            fail(error instanceof Error ? error : new LocalReadError('浏览器资源上限已到达。'));
            return;
          }
          size += chunk.length;
          if (size > MAX_RESOURCE_BYTES) {
            fail(new LocalReadError('解压后的浏览器资源超过 5 MiB。'));
            return;
          }
          buffers.push(chunk);
        });
        decoded.on('end', () => finish(Buffer.concat(buffers)));
      },
    );
    request.on('error', reject);
    request.end();
  });
}
