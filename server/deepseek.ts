import OpenAI from 'openai';
import { z } from 'zod';
import {
  serverToolCallSchema,
  serverToolStepsSchema,
  sourceSchema,
  type ChatEvent,
  type ServerToolSteps,
  type Source,
} from '../shared/chat-api';
import type { Config } from './config';

export class UpstreamError extends Error {}

type CompletionBody = Record<string, unknown>;

function clientFor(config: Config, request: typeof fetch) {
  return new OpenAI({
    apiKey: config.apiKey,
    baseURL: 'https://api.deepseek.com',
    fetch: request,
    maxRetries: 0,
    timeout: 600_000,
  });
}

function reportUpstream(error: unknown): never {
  if (!(error instanceof OpenAI.APIError)) throw error;
  const messages: Record<number, string> = {
    400: '模型未接受请求，可能是上下文过长或当前模型不支持联网。请新建对话或关闭联网后重试。',
    401: 'API Key 无效，请检查服务端配置。',
    402: 'DeepSeek 余额不足。',
    429: 'DeepSeek 请求过于频繁，请稍后重试。',
  };
  throw new UpstreamError(messages[error.status ?? 0] ?? 'DeepSeek 请求失败，请稍后重试。');
}

export function requestCompletion(
  config: Config,
  body: CompletionBody & { stream: true },
  signal: AbortSignal,
  request?: typeof fetch,
): Promise<AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>>;
export function requestCompletion(
  config: Config,
  body: CompletionBody,
  signal: AbortSignal,
  request?: typeof fetch,
): Promise<OpenAI.Chat.Completions.ChatCompletion>;
export async function requestCompletion(
  config: Config,
  body: CompletionBody,
  signal: AbortSignal,
  request = fetch,
): Promise<
  | OpenAI.Chat.Completions.ChatCompletion
  | AsyncIterable<OpenAI.Chat.Completions.ChatCompletionChunk>
> {
  try {
    // DeepSeek accepts extension fields (thinking, native web tools and server_tool_calls).
    // Keep these fields intact; SDK owns HTTP, JSON decoding, SSE framing and cancellation.
    const params = {
      model: config.model,
      messages: [],
      max_tokens: 12000,
      thinking: { type: 'disabled' },
      ...body,
    } as OpenAI.Chat.Completions.ChatCompletionCreateParams;
    return await clientFor(config, request).chat.completions.create(params, { signal });
  } catch (error) {
    reportUpstream(error);
  }
}

export const chunkSchema = z.object({
  error: z.unknown().optional(),
  choices: z
    .array(
      z.object({
        finish_reason: z.string().nullable().optional(),
        server_tool_event: z
          .object({ type: z.string(), call: serverToolCallSchema.partial().optional() })
          .optional(),
        delta: z
          .object({
            content: z.string().nullable().optional(),
            server_tool_calls: serverToolStepsSchema.optional(),
            annotations: z
              .array(z.object({ type: z.string(), url_citation: sourceSchema.optional() }))
              .optional(),
          })
          .optional(),
      }),
    )
    .default([]),
});

export function webEvents(choice: z.infer<typeof chunkSchema>['choices'][number]): ChatEvent[] {
  const events: ChatEvent[] = [];
  const tool = choice.server_tool_event;
  if (tool?.type === 'call_started')
    events.push({
      type: 'progress',
      message: tool.call?.action?.type === 'search' ? '正在搜索网页' : '正在读取网页',
    });
  if (tool?.type === 'call_completed') {
    if (tool.call?.status === 'failed')
      events.push({
        type: 'notice',
        message:
          tool.call.error?.code === 'url_not_accessible'
            ? '无法访问该网页，可能需要登录或网站限制抓取。回答将缺少该来源。'
            : '本次联网请求未成功，回答可能缺少相关来源。',
      });
    events.push({ type: 'progress', message: '正在整理回复' });
  }
  const delta = choice.delta;
  if (delta?.server_tool_calls || delta?.annotations) {
    const steps: ServerToolSteps = delta.server_tool_calls ?? [];
    const sources = new Map<string, Source>();
    for (const step of steps)
      for (const call of step.calls) {
        if (call.status !== 'completed') continue;
        if (call.page) sources.set(call.page.url, call.page);
        for (const source of call.sources ?? []) sources.set(source.url, source);
      }
    for (const annotation of delta.annotations ?? [])
      if (annotation.url_citation)
        sources.set(annotation.url_citation.url, annotation.url_citation);
    events.push({ type: 'web', sources: [...sources.values()], steps });
  }
  return events;
}
