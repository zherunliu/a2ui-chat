import { Agent, Conversation, LLM, Permissions, Tools } from '@yukino.js/yukino';
import { DEFAULT_AGENT_LIMITS } from '../shared/agent';
import type { ChatEvent, ChatRequest } from '../shared/chat-api';
import type { Config } from './config';
import { createReadTools, type ReadToolOptions } from './read-tools';

export type HarnessOptions = ReadToolOptions & {
  tools?: boolean;
  client?: LLM.Client.LLMClient;
  history?: Conversation.Message[];
  onComplete?: (history: Conversation.Message[]) => void;
};

/** One request owns one Yukino runtime; browser history is the only retained session state. */
export async function* runHarness(
  config: Config,
  messages: ChatRequest['messages'],
  prompt: string,
  signal: AbortSignal,
  send: (event: ChatEvent) => void,
  options: HarnessOptions = {},
): AsyncGenerator<string> {
  const conversation = new Conversation.ConversationManager();
  if (options.history) conversation.appendMessages(options.history);
  conversation.appendMessages(messages.map(({ role, content }) => ({ role, content })));
  const client =
    options.client ??
    new LLM.OpenAI.OpenAICompatClient(
      {
        name: 'deepseek',
        protocol: 'openai-compat',
        base_url: 'https://api.deepseek.com',
        model: config.model,
        api_key: config.apiKey,
        thinking: 'off',
      },
      prompt,
    );
  client.setSystemPrompt(prompt);
  client.setMaxOutputTokens?.(12000);
  const registry = new Tools.Registry.ToolRegistry();
  const limits = config.agentLimits ?? DEFAULT_AGENT_LIMITS;
  if (options.tools !== false)
    for (const tool of createReadTools(config, signal, send, options)) registry.register(tool);
  const checker = new Permissions.PermissionChecker(process.cwd());
  checker.readOnly = true;
  const agent = new Agent.Agent({
    client,
    registry,
    checker,
    conversation,
    cwd: process.cwd(),
    abortSignal: signal,
    maxIterations: limits.rounds,
    taskManager: null,
    onPermissionRequest: async () => 'deny',
  });
  try {
    for await (const event of agent.run()) {
      signal.throwIfAborted();
      if (event.type === 'stream_text') yield event.text;
      else if (event.type === 'tool_use')
        send({ type: 'progress', message: `正在调用 ${event.toolName}` });
      else if (event.type === 'error') throw event.error;
      else if (event.type === 'retry')
        send({ type: 'notice', message: '模型请求失败，正在重试。' });
      else if (event.type === 'compact') send({ type: 'progress', message: event.message });
      else if (
        event.type === 'loop_complete' &&
        event.stopReason !== 'end_turn' &&
        event.stopReason !== 'stop'
      )
        send({ type: 'notice', message: `本轮执行结束：${event.stopReason}` });
    }
    signal.throwIfAborted();
    options.onComplete?.(conversation.getMessages());
  } finally {
    await registry.dispose();
  }
}
