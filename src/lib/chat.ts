import { replaceSurfaceMessages } from './a2ui/action';
import { toolContext } from '../../shared/tool-context';
import { MAX_AGENT_CALLS } from '../../shared/agent';
import { z } from 'zod';
import { localReadSchema } from '../../shared/local-read';
import type { A2uiClientAction } from '@a2ui/web_core/v0_9';
import { serverToolStepsSchema, sourceSchema } from '../../shared/chat-api';

export const messageSchema = z.object({
  id: z.string(),
  role: z.enum(['user', 'assistant']),
  text: z.string(),
  a2ui: z.array(z.unknown()).optional(),
  notices: z.array(z.string()).optional(),
  modelText: z.string().optional(),
  sources: z.array(sourceSchema).optional(),
  serverToolCalls: serverToolStepsSchema.optional(),
  localReads: z.array(localReadSchema).max(MAX_AGENT_CALLS).optional(),
  status: z.enum(['streaming', 'complete', 'stopped', 'error']).optional(),
});
export type Message = z.infer<typeof messageSchema>;
export const historySchema = z.array(messageSchema).max(2000);
export const storageKey = 'a2ui-chat:conversation:v1';
export const sessionsKey = 'a2ui-chat:sessions:v1';
export const sessionSchema = z.object({
  id: z.string(),
  title: z.string(),
  updatedAt: z.number(),
  messages: historySchema,
});
export type Session = z.infer<typeof sessionSchema>;
export const sessionsSchema = z.object({
  activeId: z.string(),
  sessions: z.array(sessionSchema).min(1).max(50),
});

export function newSession(): Session {
  return { id: crypto.randomUUID(), title: '新对话', updatedAt: Date.now(), messages: [] };
}

const recoverableHistory = z.array(z.unknown()).transform((entries) =>
  entries
    .flatMap((entry) => {
      const message = messageSchema.safeParse(entry);
      return message.success ? [message.data] : [];
    })
    .slice(0, 2000),
);
const recoverableSession = sessionSchema.extend({ messages: recoverableHistory });

export function loadSessions(storage?: Pick<Storage, 'getItem'>) {
  const initial = newSession();
  let data = { activeId: initial.id, sessions: [initial] };
  let damaged: { key: string; raw: string } | undefined;
  try {
    const source = storage ?? window.localStorage;
    const saved = source.getItem(sessionsKey);
    const key = saved === null ? storageKey : sessionsKey;
    const raw = saved ?? source.getItem(storageKey);
    if (raw !== null) {
      try {
        const parsed: unknown = JSON.parse(raw);
        if (key === storageKey) {
          const history = historySchema.safeParse(parsed);
          if (history.success) initial.messages = history.data;
          else {
            damaged = { key, raw };
            initial.messages = recoverableHistory.parse(parsed);
          }
        } else {
          const valid = sessionsSchema.safeParse(parsed);
          if (valid.success) data = valid.data;
          else {
            damaged = { key, raw };
            const envelope = z.object({ sessions: z.array(z.unknown()) }).safeParse(parsed);
            if (envelope.success) {
              const sessions = envelope.data.sessions
                .flatMap((item) => {
                  const session = recoverableSession.safeParse(item);
                  return session.success ? [session.data] : [];
                })
                .slice(0, 50);
              const active = z.object({ activeId: z.string() }).safeParse(parsed);
              if (sessions.length)
                data = {
                  sessions,
                  activeId: active.success ? active.data.activeId : sessions[0].id,
                };
            }
          }
        }
      } catch {
        damaged = { key, raw };
      }
    }
    if (!data.sessions.some((session) => session.id === data.activeId))
      data.activeId = data.sessions[0].id;
    // A reload interrupts the network request. Do not leave a persisted answer permanently generating.
    for (const session of data.sessions)
      for (const message of session.messages) {
        if (message.status === 'streaming') {
          message.status = 'stopped';
          message.notices = [...(message.notices ?? []), '回复未完成，可重新生成'];
        }
      }
    return { ...data, damaged, storageError: '', writable: true };
  } catch {
    return {
      ...data,
      damaged,
      storageError: '浏览器无法读取本地存储，本次对话仅在当前页面保留。',
      writable: false,
    };
  }
}

export function toModelMessages(messages: Message[]) {
  return messages
    .map((message) => ({
      role: message.role,
      content:
        message.modelText ??
        `${message.text}${message.a2ui?.length ? `\n<a2ui-json>${JSON.stringify(message.a2ui)}</a2ui-json>` : ''}${message.localReads?.length ? `\n<local-read-results>${JSON.stringify(toolContext(message.localReads))}</local-read-results>` : ''}`,
      ...(message.role === 'assistant' && message.serverToolCalls?.length
        ? { server_tool_calls: message.serverToolCalls }
        : {}),
    }))
    .filter((message) => message.content.trim());
}

export function actionText(action: A2uiClientAction, surface: unknown[]) {
  return `[UI_ACTION]\n${JSON.stringify({ action: { name: action.name, surfaceId: action.surfaceId, sourceComponentId: action.sourceComponentId, context: action.context }, surface })}`;
}

// Editing an earlier turn must also undo later in-place A2UI updates.
export function historyBefore(messages: Message[], index: number): Message[] {
  let base = messages.slice(0, index);
  for (const message of messages.slice(index).reverse()) {
    if (!message.modelText?.startsWith('[UI_ACTION]\n')) continue;
    try {
      const snapshot = z
        .object({ action: z.object({ surfaceId: z.string() }), surface: z.array(z.unknown()) })
        .parse(JSON.parse(message.modelText.slice('[UI_ACTION]\n'.length)));
      base = base.map((item) =>
        item.a2ui?.some((value) => {
          const parsed = z
            .object({ createSurface: z.object({ surfaceId: z.string() }) })
            .safeParse(value);
          return (
            parsed.success && parsed.data.createSurface.surfaceId === snapshot.action.surfaceId
          );
        })
          ? {
              ...item,
              a2ui: replaceSurfaceMessages(
                item.a2ui ?? [],
                snapshot.action.surfaceId,
                snapshot.surface,
              ),
            }
          : item,
      );
    } catch {
      /* Legacy entries without action snapshots cannot be rolled back. */
    }
  }
  return base;
}
