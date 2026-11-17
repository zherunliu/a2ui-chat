import { randomUUID } from 'node:crypto';
import type { TerminalCommand } from './terminal';
import { permissionRequest, terminalPermissionRequest } from '../../shared/permission';
import type { ChatEvent } from '../../shared/chat-api';
import { authorizeUrl, LocalReadError, type Grant } from './policy';

export class PermissionBroker {
  constructor(private readonly timeoutMs = 120000) {}

  private pending = new Map<string, (approved: boolean, scope: 'once' | 'task') => void>();

  settle(id: string, approved: boolean, scope: 'once' | 'task' = 'once'): boolean {
    const finish = this.pending.get(id);
    if (!finish) return false;
    finish(approved, scope);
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

  forTerminalRequest(send: (event: ChatEvent) => void) {
    let granted = false;
    let networkGranted = false;
    return async (command: TerminalCommand, signal: AbortSignal) => {
      signal.throwIfAborted();
      if (granted && (!command.network || networkGranted)) return;
      if (
        !(await this.ask(command.cwd, 'terminal', signal, send, command, () => {
          granted = true;
          networkGranted ||= Boolean(command.network);
        }))
      )
        throw new LocalReadError('用户拒绝了终端命令，未执行。');
    };
  }

  private async ask(
    url: string,
    mode: 'http' | 'browser' | 'terminal',
    signal: AbortSignal,
    send: (event: ChatEvent) => void,
    command?: TerminalCommand,
    onTaskGrant?: () => void,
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
      this.pending.set(id, (approved, scope) => {
        if (approved && scope === 'task') onTaskGrant?.();
        cleanup();
        resolve(approved);
      });
      signal.addEventListener('abort', cancel, { once: true });
      send({
        type: 'permission',
        request: command
          ? terminalPermissionRequest(
              id,
              command.command,
              command.cwd,
              command.network,
              command.timeoutMs,
            )
          : permissionRequest(id, url, mode),
      });
    });
  }
}
