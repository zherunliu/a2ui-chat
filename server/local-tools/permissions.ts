import { randomUUID } from 'node:crypto';
import { permissionRequest } from '../../shared/permission';
import type { ChatEvent } from '../../shared/chat-api';
import { authorizeUrl, LocalReadError, type Grant } from './policy';

export class PermissionBroker {
  constructor(private readonly timeoutMs = 120000) {}

  private pending = new Map<string, (approved: boolean) => void>();

  settle(id: string, approved: boolean): boolean {
    const finish = this.pending.get(id);
    if (!finish) return false;
    finish(approved);
    return true;
  }

  forRequest(grants: Grant[], send: (event: ChatEvent) => void) {
    const decisions = new Map<string, boolean>();
    return async (url: URL, signal: AbortSignal): Promise<void> => {
      signal.throwIfAborted();
      try {
        authorizeUrl(url.href, grants);
        return;
      } catch (error) {
        if (!(error instanceof LocalReadError)) throw error;
      }
      if (!decisions.has(url.href)) {
        const approved = await this.ask(url.href, 'http', signal, send);
        decisions.set(url.href, approved);
      }
      if (!decisions.get(url.href))
        throw new LocalReadError('用户拒绝了本次读取，未访问目标地址。');
    };
  }
  forBrowserRequest(send: (event: ChatEvent) => void) {
    const decisions = new Map<string, Promise<void>>();
    let queue = Promise.resolve();
    return (url: URL, signal: AbortSignal): Promise<void> => {
      const previous = decisions.get(url.origin);
      if (previous) return previous.then(() => signal.throwIfAborted());
      if (decisions.size >= 8)
        return Promise.reject(new LocalReadError('单轮最多申请 8 个浏览器来源。'));
      const decision = queue.then(async () => {
        signal.throwIfAborted();
        if (!(await this.ask(url.origin, 'browser', signal, send)))
          throw new LocalReadError('用户拒绝了此网站的浏览器读取。');
      });
      decisions.set(url.origin, decision);
      // Serialize different origins; concurrent resources from the same origin share one decision.
      queue = decision.catch(() => undefined);
      return decision;
    };
  }

  private async ask(
    url: string,
    mode: 'http' | 'browser',
    signal: AbortSignal,
    send: (event: ChatEvent) => void,
  ) {
    signal.throwIfAborted();
    if (this.pending.size >= 32) throw new LocalReadError('等待授权的请求过多，请稍后重试。');
    const id = randomUUID();
    return new Promise<boolean>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
        this.pending.delete(id);
        send({ type: 'permission_end', id });
      };
      const cancel = () => {
        cleanup();
        reject(signal.reason);
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new LocalReadError('授权等待超时，未执行待授权操作。'));
      }, this.timeoutMs);
      this.pending.set(id, (approved) => {
        cleanup();
        resolve(approved);
      });
      signal.addEventListener('abort', cancel, { once: true });
      send({
        type: 'permission',
        request: permissionRequest(id, url, mode),
      });
    });
  }
}
