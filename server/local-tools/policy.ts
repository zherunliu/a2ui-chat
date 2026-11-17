import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';
import ipaddr from 'ipaddr.js';

export class LocalReadError extends Error {}
export interface Grant {
  url: string;
  origin: string;
  path: string;
  search: string;
  subtree: boolean;
}
export interface Address {
  address: string;
  family: number;
}
export type ResolveHost = (hostname: string) => Promise<Address[]>;
export const resolveHost: ResolveHost = (hostname) =>
  lookup(hostname, { all: true, verbatim: true });

export function parseUrl(value: string): URL {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new LocalReadError('地址格式无效。');
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.hash) {
    throw new LocalReadError('只允许不含账号、密码和片段的 HTTP/HTTPS 地址。');
  }
  // Different servers may decode paths differently. Do not authorize ambiguous encodings.
  if (
    /%(?:2e|2f|5c|25)/i.test(url.pathname) ||
    /[;\\]/.test(url.pathname) ||
    /[\\\r\n\t]/.test(value)
  ) {
    throw new LocalReadError('地址包含不允许的路径编码。');
  }
  return url;
}

export function parseAllowlist(raw = '[]'): Grant[] {
  const values: unknown = JSON.parse(raw);
  if (
    !Array.isArray(values) ||
    values.length > 32 ||
    values.some((value) => typeof value !== 'string')
  ) {
    throw new Error('LOCAL_READ_ALLOWLIST must be a JSON array of at most 32 URLs.');
  }
  return values.map((value: string) => {
    const subtree = value.endsWith('/*');
    const url = parseUrl(subtree ? value.slice(0, -1) : value);
    if (url.hostname.includes('*') || url.pathname.includes('*') || (subtree && url.search)) {
      throw new Error('Only a trailing path /* is supported in LOCAL_READ_ALLOWLIST.');
    }
    return { url: value, origin: url.origin, path: url.pathname, search: url.search, subtree };
  });
}

export function authorizeUrl(value: string, grants: Grant[]): URL {
  const url = parseUrl(value);
  const allowed = grants.some(
    (grant) =>
      grant.origin === url.origin &&
      grant.search === url.search &&
      (grant.subtree ? url.pathname.startsWith(grant.path) : grant.path === url.pathname),
  );
  if (!allowed)
    throw new LocalReadError(
      '该地址未获授权。请在服务端白名单中配置准确的协议、主机、端口和路径。',
    );
  return url;
}

export function validateAddress(address: string, port: number, appPort: number): void {
  if (!ipaddr.isValid(address)) throw new LocalReadError('域名解析结果无效。');
  const ip = ipaddr.process(address);
  if (!['unicast', 'private', 'uniqueLocal', 'loopback'].includes(ip.range())) {
    throw new LocalReadError('不允许访问链路本地、元数据、组播或特殊保留地址。');
  }
  if (ip.range() === 'loopback' && port === appPort)
    throw new LocalReadError('不能通过本机工具访问聊天服务自身。');
  // Azure's platform virtual address is not covered by link-local ranges.
  if (['168.63.129.16', 'fd00:ec2::254'].includes(ip.toString()))
    throw new LocalReadError('不允许访问云平台元数据服务。');
}

export async function resolveTarget(
  url: URL,
  appPort: number,
  signal: AbortSignal,
  resolve = resolveHost,
): Promise<Address[]> {
  signal.throwIfAborted();
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  let onAbort: () => void = () => undefined;
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(signal.reason);
    signal.addEventListener('abort', onAbort, { once: true });
  });
  try {
    const addresses = isIP(hostname)
      ? [{ address: hostname, family: isIP(hostname) }]
      : await Promise.race([resolve(hostname), aborted]);
    if (!addresses.length) throw new LocalReadError('域名没有可用地址。');
    const port = Number(url.port || (url.protocol === 'https:' ? 443 : 80));
    for (const address of addresses) validateAddress(address.address, port, appPort);
    signal.throwIfAborted();
    return addresses;
  } finally {
    signal.removeEventListener('abort', onAbort);
  }
}
