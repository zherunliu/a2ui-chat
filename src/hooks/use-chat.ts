import { replaceSurfaceMessages } from '../lib/a2ui/action';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import type { A2uiClientAction, A2uiMessage } from '@a2ui/web_core/v0_9';
import type { PermissionRequest } from '../../shared/permission';
import { chatEventSchema, configSchema } from '../../shared/chat-api';
import { WEATHER_ACTION } from '../../shared/weather-action';
import { readLines } from '../../shared/stream';
import { lookupWeather } from '../lib/weather-action';
import {
  actionText,
  historyBefore,
  loadSessions,
  newSession,
  sessionsKey,
  toModelMessages,
  type Message,
} from '../lib/chat';

export type UiAction = { target: string; value: A2uiClientAction; surface: A2uiMessage[] };
type WeatherStatus =
  { target: string; status: 'pending' } | { target: string; status: 'error'; message: string };

export function useChat() {
  const [initial] = useState(() => loadSessions());
  const damaged = useRef(initial.damaged);
  const [sessions, setSessions] = useState(initial.sessions);
  const [activeId, setActiveId] = useState(initial.activeId);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('正在回复');
  const [weatherStatus, setWeatherStatus] = useState<WeatherStatus | null>(null);
  const [error, setError] = useState('');
  const [storageError, setStorageError] = useState(initial.storageError);
  const [config, setConfig] = useState<z.infer<typeof configSchema>>();
  const [permission, setPermission] = useState<PermissionRequest | null>(null);
  const abort = useRef<AbortController | null>(null);
  const retry = useRef<(() => void) | null>(null);
  const messages = sessions.find((session) => session.id === activeId)?.messages ?? [];

  useEffect(() => {
    const controller = new AbortController();
    fetch('/api/config', { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const value = configSchema.parse(await response.json());
        setConfig(value);
      })
      .catch(() => {
        if (!controller.signal.aborted) setError('无法连接服务，请刷新页面重试。');
      });
    return () => {
      controller.abort();
      abort.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!initial.writable) return;
    const save = () => {
      try {
        if (damaged.current) {
          const { key, raw } = damaged.current;
          // Legacy history lives under a separate key and is already preserved.
          if (key === sessionsKey) {
            localStorage.setItem(`${key}:backup:${crypto.randomUUID()}`, raw);
          }
          damaged.current = undefined;
        }
        localStorage.setItem(sessionsKey, JSON.stringify({ sessions, activeId }));
        setStorageError(initial.damaged ? '部分历史记录无法读取，原始数据已保留。' : '');
      } catch {
        setStorageError('对话保存失败，请导出记录');
      }
    };
    const timer = setTimeout(save, busy ? 400 : 0);
    window.addEventListener('pagehide', save);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('pagehide', save);
    };
  }, [sessions, activeId, busy, initial]);

  async function runWeather(action: UiAction) {
    const controller = new AbortController();
    abort.current = controller;
    const { target } = action;
    setBusy(true);
    setWeatherStatus({ target, status: 'pending' });
    try {
      const update = await lookupWeather(action.value, controller.signal);
      if (controller.signal.aborted) return;
      // Append the clicked surface's current input snapshot and result without rebuilding siblings.
      const snapshot = action.surface.at(-1);
      const updates =
        snapshot && 'updateDataModel' in snapshot && snapshot.updateDataModel.path === '/'
          ? [snapshot, update]
          : [update];
      setSessions((current) =>
        current.map((session) =>
          session.id === activeId
            ? {
                ...session,
                updatedAt: Date.now(),
                messages: session.messages.map((message) =>
                  message.id === target && message.a2ui
                    ? { ...message, a2ui: [...message.a2ui, ...updates] }
                    : message,
                ),
              }
            : session,
        ),
      );
    } catch (failure) {
      if (!controller.signal.aborted) {
        setWeatherStatus({
          target,
          status: 'error',
          message: failure instanceof Error ? failure.message : '天气查询失败，请重试。',
        });
      }
    } finally {
      setWeatherStatus((current) => (current?.status === 'pending' ? null : current));
      abort.current = null;
      setBusy(false);
    }
  }

  async function run(base: Message[], prompt: string, action?: UiAction) {
    if (abort.current || !prompt.trim()) return;
    if (action?.value.name === WEATHER_ACTION) return runWeather(action);
    if (base.length >= 1998) {
      setError('当前会话已达记录上限，请新建对话。');
      return;
    }
    const controller = new AbortController();
    abort.current = controller;
    const sessionId = activeId;
    const publish = (next: Message[]) =>
      setSessions((current) =>
        current.map((session) =>
          session.id === sessionId
            ? {
                ...session,
                messages: next,
                updatedAt: Date.now(),
                title:
                  next.find((message) => message.role === 'user')?.text.slice(0, 28) ?? '新对话',
              }
            : session,
        ),
      );
    setBusy(true);
    setProgress('正在回复');
    setError('');
    const user: Message = {
      id: crypto.randomUUID(),
      role: 'user',
      text: prompt,
      ...(action ? { modelText: actionText(action.value, action.surface) } : {}),
    };
    const assistant: Message = {
      id: crypto.randomUUID(),
      role: 'assistant',
      text: '',
      status: 'streaming',
    };
    const actionBase = action
      ? base.map((message) =>
          message.id === action.target
            ? {
                ...message,
                a2ui: replaceSurfaceMessages(
                  message.a2ui ?? [],
                  action.value.surfaceId,
                  action.surface,
                ),
              }
            : message,
        )
      : base;
    let next = [...actionBase, user, assistant];
    const applyUi = (updates: unknown[]) => {
      if (action) {
        next = next.map((message) =>
          message.id === action.target
            ? { ...message, a2ui: [...(message.a2ui ?? []), ...updates] }
            : message,
        );
      } else assistant.a2ui = [...(assistant.a2ui ?? []), ...updates];
    };
    publish(next);
    retry.current = () => void run(base, prompt, action);
    try {
      const modelMessages = toModelMessages([...actionBase, user]);
      const context = modelMessages.slice(-100);
      if (context[0]?.role === 'assistant') context.shift();
      if (context.length < modelMessages.length) assistant.notices = ['仅使用最近 100 条消息'];
      const response = await fetch('/api/chat', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: context,
          ...(action
            ? { action: action.value, surfaceId: action.value.surfaceId, surface: action.surface }
            : {}),
        }),
      });
      if (!response.ok) {
        const result = z
          .object({ error: z.string() })
          .safeParse(await response.json().catch(() => null));
        throw new Error(
          result.success ? result.data.error : `请求失败（${response.status}），请重试。`,
        );
      }
      if (!response.body) throw new Error('未收到回复，请重试。');
      let done = false;
      let updated = false;
      for await (const line of readLines(response.body)) {
        if (!line) continue;
        const event = chatEventSchema.parse(JSON.parse(line));
        switch (event.type) {
          case 'permission_end':
            setProgress('正在执行本机工具');
            setPermission((current) => (current?.id === event.id ? null : current));
            break;
          case 'permission':
            setPermission(event.request);
            setProgress('等待本机读取授权');
            break;
          case 'text':
            assistant.text += event.text;
            break;
          case 'ui':
            updated = true;
            applyUi(event.messages);
            break;
          case 'web':
            assistant.sources = [
              ...new Map(
                [...(assistant.sources ?? []), ...event.sources].map((source) => [
                  source.url,
                  source,
                ]),
              ).values(),
            ];
            assistant.serverToolCalls = [...(assistant.serverToolCalls ?? []), ...event.steps];
            break;
          case 'local_read':
            assistant.localReads = [...(assistant.localReads ?? []), event.result];
            break;
          case 'progress':
            setProgress(event.message);
            break;
          case 'notice':
            assistant.notices = [...(assistant.notices ?? []), event.message];
            break;
          case 'error':
            throw new Error(event.message);
          case 'done':
            done = true;
            break;
        }
        next = next.map((message) => (message.id === assistant.id ? { ...assistant } : message));
        publish(next);
      }
      if (!done) throw new Error('回复意外中断，请重试。');
      if (!assistant.text.trim() && action && updated) assistant.text = '界面已更新。';
      assistant.status = 'complete';
      retry.current = null;
    } catch (failure) {
      assistant.status = controller.signal.aborted ? 'stopped' : 'error';
      const notice = controller.signal.aborted
        ? '已停止生成。'
        : failure instanceof Error
          ? failure.message
          : '请求失败，请重试。';
      assistant.notices = [...(assistant.notices ?? []), notice];
      if (!controller.signal.aborted) setError(notice);
    } finally {
      publish(next.map((message) => (message.id === assistant.id ? { ...assistant } : message)));
      setPermission(null);
      abort.current = null;
      setBusy(false);
    }
  }

  function createSession() {
    if (busy) return;
    if (sessions.length >= 50) {
      setError('会话已满，请导出或删除');
      return;
    }
    const session = newSession();
    setSessions((current) => [session, ...current]);
    setActiveId(session.id);
    setError('');
    retry.current = null;
  }
  function selectSession(id: string) {
    if (!busy) {
      setActiveId(id);
      setError('');
      retry.current = null;
    }
  }
  function deleteSession(id: string) {
    if (busy) return;
    const remaining = sessions.filter((session) => session.id !== id);
    if (!remaining.length) remaining.push(newSession());
    setSessions(remaining);
    if (activeId === id) setActiveId(remaining[0].id);
    setError('');
    retry.current = null;
  }
  function resend(index: number, text: string) {
    void run(historyBefore(messages, index), text);
  }
  const lastUser = messages.findLastIndex((message) => message.role === 'user');
  const canRegenerate = lastUser >= 0 && !messages[lastUser].modelText && !busy;
  return {
    messages,
    sessions,
    activeId,
    busy,
    progress,
    weatherStatus,
    error,
    storageError,
    config,
    permission,
    decidePermission: async (id: string, approved: boolean) => {
      const response = await fetch(`/api/permissions/${encodeURIComponent(id)}`, {
        method: 'POST',
        signal: abort.current?.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ approved }),
      });
      if (!response.ok)
        throw new Error(
          response.status === 410 ? '授权请求已过期，请停止后重试。' : '无法提交授权，请重试。',
        );
      setPermission((current) => (current?.id === id ? null : current));
    },
    run,
    createSession,
    selectSession,
    deleteSession,
    resend,
    canRegenerate,
    regenerate: () => {
      if (canRegenerate) resend(lastUser, messages[lastUser].text);
    },
    stop: () => abort.current?.abort(),
    retry: retry.current,
    clearError: () => setError(''),
  };
}
