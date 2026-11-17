import { buildA2uiActionPrompt } from '../shared/a2ui-action';
import { correctA2uiBlock } from './a2ui/correct';
import { DEFAULT_AGENT_LIMITS } from '../shared/agent';
import { PermissionBroker } from './local-tools/permissions';
import { Router } from 'express';
import { runHarness, type HarnessOptions } from './harness';
import { LocalReadError } from './local-tools/policy';
import { z } from 'zod';
import { chatRequestSchema, type ChatEvent } from '../shared/chat-api';
import { createA2uiStreamFilter } from '../src/lib/a2ui/extract';
import { validateBlock, validateSurfaceSnapshot } from '../src/lib/a2ui/validate';
import { A2UI_OPEN_TAG } from '../src/lib/a2ui/constants';
import { systemPrompt, actionSystemPrompt } from './prompt';
import { UpstreamError } from './deepseek';
import type { Config } from './config';

export function createChatRouter(config: Config) {
  const router = Router();
  const permissions = new PermissionBroker();
  router.post('/permissions/:id', (req, res) => {
    const decision = z.object({ approved: z.boolean() }).strict().safeParse(req.body);
    if (!decision.success) {
      res.status(400).json({ error: '授权响应格式无效。' });
      return;
    }
    if (!permissions.settle(req.params.id, decision.data.approved)) {
      res.status(410).json({ error: '此授权请求已结束，请重新发起读取。' });
      return;
    }
    res.status(204).end();
  });
  router.post('/chat', async (req, res) => {
    const parsed = chatRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '消息格式不正确，或对话过长。请新建对话后重试。' });
      return;
    }
    if (!config.apiKey) {
      res
        .status(503)
        .json({ error: '未读取到 DEEPSEEK_API_KEY。请在设置该变量的终端中重新启动服务。' });
      return;
    }
    if (parsed.data.surface) {
      const invalid = validateSurfaceSnapshot(parsed.data.surface, parsed.data.surfaceId!);
      if (invalid) {
        res.status(400).json({ error: '原界面数据无效，请重新生成界面。' });
        return;
      }
    }
    const abort = new AbortController();
    const timeout = setTimeout(
      () => abort.abort(),
      (config.agentLimits ?? DEFAULT_AGENT_LIMITS).timeoutMs,
    );
    res.on('close', () => {
      if (!res.writableEnded) abort.abort();
    });
    const send = (event: ChatEvent) => {
      if (!res.destroyed) res.write(JSON.stringify(event) + '\n');
    };
    try {
      res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();
      const prompt = parsed.data.surfaceId ? actionSystemPrompt : systemPrompt;
      const modelMessages = parsed.data.action
        ? [
            ...parsed.data.messages.slice(0, -1),
            {
              role: 'user' as const,
              content: buildA2uiActionPrompt(parsed.data.action, parsed.data.surface!),
            },
          ]
        : parsed.data.messages;
      let runtimeHistory: HarnessOptions['history'];
      const upstream = runHarness(config, modelMessages, prompt, abort.signal, send, {
        onComplete: (history) => {
          runtimeHistory = history;
        },
        authorize: permissions.forRequest(config.localReadGrants, send),
        authorizeBrowser: permissions.forBrowserRequest(send),
      });
      const filter = createA2uiStreamFilter();
      const emitted: unknown[] = [];
      const failures: { error: string; rawBlock?: string }[] = [];
      const previous = () => [...(parsed.data.surface ?? []), ...emitted];
      const emitUi = (messages: unknown[]) => {
        emitted.push(...messages);
        send({ type: 'ui', messages });
      };
      for await (const content of upstream) {
        const output = filter.push(content);
        if (output.text) send({ type: 'text', text: output.text });
        for (const block of output.blocks) {
          const ui = validateBlock(block, parsed.data.surfaceId, previous());
          if (ui.messages) emitUi(ui.messages);
          else failures.push({ error: ui.error ?? 'Invalid A2UI', rawBlock: block });
        }
      }
      const tail = filter.flush();
      if (tail.startsWith(A2UI_OPEN_TAG)) {
        failures.push({
          error: 'Unclosed A2UI block. Return the complete message array.',
          rawBlock: tail,
        });
      } else if (tail) send({ type: 'text', text: tail });
      if (parsed.data.surfaceId && !emitted.length && !failures.length)
        failures.push({
          error: 'The action requires an in-place UI update; no A2UI block was returned.',
        });
      // Bound repair calls per response while preserving every valid block, as the reference host does.
      let failed = failures.length > 3;
      for (const failure of failures.slice(0, 3)) {
        send({ type: 'progress', message: '正在修正界面' });
        const fixed = await correctA2uiBlock({
          config,
          system: prompt,
          history: runtimeHistory ?? [],
          ...failure,
          signal: abort.signal,
          send,
          surfaceId: parsed.data.surfaceId,
          surface: previous(),
        });
        if (fixed.messages) emitUi(fixed.messages);
        else {
          failed = true;
          console.warn('[a2ui-validation]', fixed.error ?? 'Correction returned no A2UI block.');
        }
      }
      if (failed) send({ type: 'notice', message: '部分界面生成失败，请重试' });
      send({ type: 'done' });
    } catch (error) {
      const message = abort.signal.aborted
        ? '请求已停止或超时，请重试。'
        : error instanceof UpstreamError || error instanceof LocalReadError
          ? error.message
          : error instanceof z.ZodError
            ? '模型返回的数据格式不正确，请重试。'
            : '无法完成回复，请检查网络后重试。';
      if (res.headersSent) send({ type: 'error', message });
      else if (!res.destroyed) res.status(502).json({ error: message });
      console.error(
        '[chat]',
        error instanceof z.ZodError
          ? error.issues.map((issue) => ({ path: issue.path, code: issue.code }))
          : error instanceof Error
            ? error.name
            : 'request failure',
      );
    } finally {
      clearTimeout(timeout);
      res.end();
    }
  });

  return router;
}
