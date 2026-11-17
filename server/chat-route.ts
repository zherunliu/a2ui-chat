import { DEFAULT_AGENT_LIMITS } from '../shared/agent';
import { PermissionBroker } from './local-tools/permissions';
import { Router } from 'express';
import { collectPublicContext } from './local-tools/public-context';
import { collectLocalReads, withLocalContext } from './local-tools/agent';
import { LocalReadError } from './local-tools/policy';
import { z } from 'zod';
import { chatRequestSchema, type ChatEvent, type ServerToolSteps } from '../shared/chat-api';
import { createA2uiStreamFilter, extractA2ui } from '../src/lib/a2ui/extract';
import { validateStructure } from '../src/lib/a2ui/structure';
import { validateBlock } from '../src/lib/a2ui/validate';
import { A2UI_OPEN_TAG } from '../src/lib/a2ui/constants';
import { systemPrompt, actionSystemPrompt } from './prompt';
import { chunkSchema, requestCompletion, UpstreamError, webEvents } from './deepseek';
import type { Config } from './config';

const completionSchema = z.object({
  choices: z.array(z.object({ message: z.object({ content: z.string().nullable() }) })),
});

export function createChatRouter(config: Config) {
  const router = Router();
  const permissions = new PermissionBroker();
  router.post('/permissions/:id', (req, res) => {
    const decision = z
      .object({ approved: z.boolean(), scope: z.enum(['once', 'task']).default('once') })
      .strict()
      .safeParse(req.body);
    if (!decision.success) {
      res.status(400).json({ error: '授权响应格式无效。' });
      return;
    }
    if (!permissions.settle(req.params.id, decision.data.approved, decision.data.scope)) {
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
      const invalid = validateStructure([], parsed.data.surface);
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
      const localReads = await collectLocalReads(config, parsed.data, abort.signal, send, {
        authorize: permissions.forRequest(config.localReadGrants, send),
        authorizeBrowser: permissions.forBrowserRequest(send),
        authorizeTerminal: permissions.forTerminalRequest(send),
      });
      const publicContext =
        localReads.length && config.webSupported
          ? await collectPublicContext(
              config,
              parsed.data,
              abort.signal,
              send,
              localReads.flatMap((result) => (result.url ? [result.url] : [])),
            )
          : undefined;
      const contextMessages = publicContext
        ? [...parsed.data.messages, publicContext, parsed.data.messages.at(-1)!]
        : parsed.data.messages;
      const modelMessages = [
        {
          role: 'system',
          content:
            (parsed.data.surfaceId ? actionSystemPrompt : systemPrompt) +
            (publicContext
              ? '\n本轮已独立完成公网资料收集和本机读取。公网工具真实执行记录及来源见上下文中的 server_tool_calls，本机结果见 local-read-results。现在只需综合这些结果回答原始任务；本阶段不再提供工具，不代表前置检索未执行。检索来源不保证摘要中每个事实正确，存在矛盾时如实说明。'
              : ''),
        },
        ...withLocalContext(contextMessages, localReads),
      ];
      const upstream = await requestCompletion(
        config,
        {
          messages: modelMessages,
          stream: true,
          ...(config.webSupported && !publicContext
            ? {
                tools: [
                  { type: 'deepseek_web_search' },
                  // Native URL reading cannot reach local targets. Keep public search available.
                  ...(!localReads.length ? [{ type: 'deepseek_read_url' }] : []),
                ],
              }
            : {}),
        },
        abort.signal,
      );
      const filter = createA2uiStreamFilter();
      let complete = false;
      let rawReply = '';
      let invalidBlock = '';
      let validationError = '';
      let uiSent = false;
      let webSteps: ServerToolSteps = [];
      for await (const value of upstream) {
        const chunk = chunkSchema.parse(value);
        if (chunk.error) throw new Error('DeepSeek 流式响应中断，请重试。');
        const choice = chunk.choices[0];
        if (choice?.finish_reason) complete = true;
        if (choice)
          for (const event of webEvents(choice)) {
            send(event);
            if (event.type === 'web') webSteps = event.steps;
          }
        if (choice?.finish_reason === 'content_filter')
          send({ type: 'notice', message: '模型未能提供这段回复，请调整问题后重试。' });
        if (choice?.finish_reason === 'length')
          send({ type: 'notice', message: '回复达到长度上限。请缩小问题范围后重试。' });
        const content = choice?.delta?.content;
        if (typeof content !== 'string') continue;
        rawReply += content;
        const output = filter.push(content);
        if (output.text) send({ type: 'text', text: output.text });
        for (const block of output.blocks) {
          if (uiSent) {
            send({ type: 'notice', message: '此回复生成了多个界面块，仅显示第一个有效块。' });
            continue;
          }
          const ui = validateBlock(block, parsed.data.surfaceId, parsed.data.surface);
          if (!ui.messages) {
            invalidBlock = block;
            validationError = ui.error ?? 'Invalid A2UI';
            continue;
          }
          uiSent = true;
          send({ type: 'ui', messages: ui.messages });
        }
      }
      const tail = filter.flush();
      if (tail.startsWith(A2UI_OPEN_TAG)) {
        invalidBlock = tail;
        validationError = 'Unclosed A2UI block. Return the complete message array.';
      } else if (tail) send({ type: 'text', text: tail });
      if (!complete) throw new Error('连接在回复完成前中断，请重试。');
      if (parsed.data.surfaceId && !uiSent && !validationError) {
        validationError = 'The action requires an in-place UI update; no A2UI block was returned.';
      }
      if (validationError && !uiSent) {
        send({ type: 'progress', message: '正在修正界面' });
        const correction = await requestCompletion(
          config,
          {
            messages: [
              ...modelMessages,
              {
                role: 'assistant',
                content: rawReply,
                ...(webSteps.length ? { server_tool_calls: webSteps } : {}),
              },
              {
                role: 'user',
                content: `Your UI failed validation: ${validationError}. Return ONLY one corrected <a2ui-json> array </a2ui-json>, no prose. Preserve the requested data and functionality. Invalid block: ${invalidBlock}`,
              },
            ],
            stream: false,
          },
          abort.signal,
        );
        const result = completionSchema.parse(correction);
        const extracted = extractA2ui(result.choices?.[0]?.message?.content ?? '');
        const fixed = extracted.messages
          ? validateBlock(
              JSON.stringify(extracted.messages),
              parsed.data.surfaceId,
              parsed.data.surface,
            )
          : undefined;
        if (fixed?.messages) send({ type: 'ui', messages: fixed.messages });
        else
          send({
            type: 'notice',
            message: '修正后界面仍未通过校验，已保留文字回复。请缩小需求后重试。',
          });
      }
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
