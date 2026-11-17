import { spawn } from 'node:child_process';
import { access, mkdtemp, realpath, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { LocalReadError } from './policy';

export const TERMINAL_ROOT = fileURLToPath(new URL('../../', import.meta.url));
export interface TerminalCommand {
  command: string;
  cwd: string;
  network?: boolean;
  timeoutMs?: number;
}
export interface TerminalResult {
  text: string;
  cwd: string;
  exitCode: number | null;
  truncated: boolean;
}
export type AuthorizeTerminal = (command: TerminalCommand, signal: AbortSignal) => Promise<void>;

function sandboxProfile(root: string, temporary: string, network: boolean) {
  const literal = (value: string) => JSON.stringify(value);
  const runtime = path.dirname(path.dirname(process.execPath));
  return `(version 1)
(deny default)
(allow process-exec process-fork)
(allow process-info* (target self))
(allow sysctl-read)
(allow file-read-metadata)
(allow file-read-data (literal "/"))
(allow mach-lookup (global-name "com.apple.system.logger") (global-name "com.apple.system.notification_center"))
(allow file-read* file-map-executable ${['/System', '/usr', '/bin', '/sbin', '/Library/Developer', '/private/etc', '/dev', root, temporary, runtime].map((value) => `(subpath ${literal(value)})`).join(' ')})
(allow file-write* (subpath ${literal(root)}) (subpath ${literal(temporary)}) (literal "/dev/null"))
(deny file-read* file-write* (regex #"(^|/)\\.env($|\\.)"))
(deny file-write* (subpath ${literal(path.join(root, '.git'))}))
${network ? '(allow network-outbound)\n(allow network-inbound (local ip "localhost:*"))' : '(deny network*)'}`;
}

export async function runTerminal(
  command: string,
  cwd: string,
  options: {
    signal: AbortSignal;
    authorize: AuthorizeTerminal;
    root?: string;
    timeoutMs?: number;
    network?: boolean;
  },
): Promise<TerminalResult> {
  if (!command.trim() || command.length > 8192 || command.includes('\0'))
    throw new LocalReadError('终端命令为空或过长。');
  if (process.platform !== 'darwin')
    throw new LocalReadError('终端工具目前需要 macOS sandbox-exec；不会退回无沙箱执行。');
  await access('/usr/bin/sandbox-exec');
  const root = await realpath(options.root ?? TERMINAL_ROOT);
  const directory = await realpath(path.resolve(root, cwd));
  if (directory !== root && !directory.startsWith(root + path.sep))
    throw new LocalReadError('终端工作目录必须位于当前项目内。');
  if (!(await stat(directory)).isDirectory()) throw new LocalReadError('终端工作目录无效。');
  const timeoutMs = Math.min(600_000, Math.max(1, options.timeoutMs ?? 180_000));
  await options.authorize(
    { command, cwd: directory, network: options.network ?? false, timeoutMs },
    options.signal,
  );
  options.signal.throwIfAborted();
  const temporary = await realpath(await mkdtemp(path.join(os.tmpdir(), 'a2ui-terminal-')));
  try {
    return await new Promise<TerminalResult>((resolve, reject) => {
      // Isolated home and environment; network is granted explicitly for this task.
      const child = spawn(
        '/usr/bin/sandbox-exec',
        [
          '-p',
          sandboxProfile(root, temporary, options.network ?? false),
          '/bin/zsh',
          '-f',
          '-c',
          command,
        ],
        {
          cwd: directory,
          detached: true,
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            PATH: `${path.dirname(process.execPath)}:/usr/bin:/bin:/usr/sbin:/sbin`,
            HOME: temporary,
            TMPDIR: temporary,
            LANG: 'en_US.UTF-8',
            TERM: 'dumb',
            CI: '1',
            GIT_OPTIONAL_LOCKS: '0',
          },
        },
      );
      const chunks: Buffer[] = [];
      let bytes = 0;
      let truncated = false;
      let timedOut = false;
      const kill = () => {
        if (child.pid) {
          try {
            process.kill(-child.pid, 'SIGKILL');
          } catch {
            /* Already exited. */
          }
        }
      };
      const cancel = () => kill();
      const timer = setTimeout(() => {
        timedOut = true;
        kill();
      }, timeoutMs);
      options.signal.addEventListener('abort', cancel, { once: true });
      const collect = (chunk: Buffer) => {
        const remaining = 64 * 1024 - bytes;
        if (remaining > 0) chunks.push(chunk.subarray(0, remaining));
        bytes += chunk.length;
        if (bytes > 64 * 1024) truncated = true;
      };
      child.stdout.on('data', collect);
      child.stderr.on('data', collect);
      child.once('error', reject);
      child.once('close', (exitCode, terminationSignal) => {
        clearTimeout(timer);
        options.signal.removeEventListener('abort', cancel);
        kill(); // Clean up same-group background children as well as the shell.
        if (options.signal.aborted) {
          reject(options.signal.reason);
          return;
        }
        const output = Buffer.concat(chunks).toString('utf8');
        const suffix =
          terminationSignal && !timedOut && !truncated
            ? `\n命令被终止（${terminationSignal}），可能触发沙箱限制。`
            : timedOut
              ? '\n命令执行超时，已终止。'
              : truncated
                ? '\n输出已截取，命令按实际退出状态报告。'
                : '';
        resolve({
          cwd: directory,
          text: output.slice(0, 23000) + suffix,
          exitCode,
          truncated: truncated || output.length > 23000,
        });
      });
      if (options.signal.aborted) cancel();
    });
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
}
