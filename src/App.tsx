import { useEffect, useRef, useState } from 'react';
import {
  ArrowUp,
  ArrowDown,
  Plus,
  Square,
  RotateCcw,
  ChartNoAxesCombined,
  SlidersHorizontal,
  Table2,
} from 'lucide-react';
import { Button } from './components/ui/button';
import { CatalogLauncher } from './components/catalog-launcher';
import { ChatMessage, Mark } from './components/chat-message';
import { SessionDialog } from './components/session-dialog';
import { suggestions } from './lib/examples';
import { useChat } from './hooks/use-chat';
import { PermissionDialog } from './components/permission-dialog';

export default function App() {
  const chat = useChat();
  const [draft, setDraft] = useState('');
  const [follow, setFollow] = useState(true);
  const tail = useRef<HTMLDivElement>(null);
  const viewport = useRef<HTMLElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (follow) tail.current?.scrollIntoView({ behavior: 'instant', block: 'end' });
  }, [chat.messages, chat.busy, follow]);
  useEffect(() => {
    if (input.current) {
      input.current.style.height = 'auto';
      input.current.style.height = `${Math.min(input.current.scrollHeight, 180)}px`;
    }
  }, [draft]);
  useEffect(() => {
    if (!chat.busy) input.current?.focus();
  }, [chat.busy]);
  function send() {
    if (!draft.trim() || chat.busy) return;
    setFollow(true);
    void chat.run(chat.messages, draft.trim());
    setDraft('');
  }
  const empty = chat.messages.length === 0;
  const icons = [ChartNoAxesCombined, SlidersHorizontal, Table2];
  return (
    <div className="app-shell">
      <header className="app-header">
        <a className="brand" href="/" aria-label="见形首页">
          <Mark />
          <span>见形</span>
          <span className="brand-caption">对话工作区</span>
        </a>
        <div className="header-actions">
          <CatalogLauncher />
          <SessionDialog
            sessions={chat.sessions}
            activeId={chat.activeId}
            busy={chat.busy}
            onSelect={(id) => {
              chat.selectSession(id);
              setDraft('');
              setFollow(true);
            }}
            onDelete={chat.deleteSession}
          />
          <span className="header-divider" />
          <Button
            variant="ghost"
            disabled={chat.busy}
            onClick={() => {
              chat.createSession();
              setDraft('');
              setFollow(true);
            }}
          >
            <Plus size={16} />
            <span>新对话</span>
          </Button>
        </div>
      </header>
      <main
        ref={viewport}
        className={`conversation ${empty ? 'is-empty' : ''}`}
        onScroll={() => {
          const el = viewport.current;
          if (el) setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 100);
        }}
      >
        {empty ? (
          <section className="welcome">
            <div className="welcome-symbol">
              <Mark />
            </div>
            <h1>从一个问题开始。</h1>
            <p className="welcome-copy">聊一个想法，读一篇网页，或一起制定计划。</p>
            <div className="suggestions">
              {suggestions.map((suggestion, index) => {
                const Icon = icons[index];
                return (
                  <button
                    key={suggestion.label}
                    onClick={() => {
                      setDraft(suggestion.prompt);
                      input.current?.focus();
                    }}
                  >
                    <Icon size={17} />
                    <span>{suggestion.label}</span>
                    <span className="suggestion-arrow">↗</span>
                  </button>
                );
              })}
            </div>
          </section>
        ) : (
          <div className="messages">
            {chat.messages.map((message, index) => (
              <ChatMessage
                key={message.id}
                message={message}
                busy={chat.busy}
                generating={chat.busy && index === chat.messages.length - 1}
                progress={chat.progress}
                canRegenerate={chat.canRegenerate && index === chat.messages.length - 1}
                onRegenerate={() => {
                  setFollow(true);
                  chat.regenerate();
                }}
                onEdit={(text) => {
                  setFollow(true);
                  chat.resend(index, text);
                }}
                onAction={(action) => {
                  setFollow(true);
                  void chat.run(chat.messages, '已提交操作', action);
                }}
              />
            ))}
          </div>
        )}
        <div ref={tail} />
      </main>
      <footer className="composer-area">
        {!follow && !empty && (
          <Button
            className="jump-bottom"
            variant="outline"
            size="icon"
            aria-label="回到最新消息"
            onClick={() => {
              setFollow(true);
              tail.current?.scrollIntoView({ behavior: 'smooth' });
            }}
          >
            <ArrowDown />
          </Button>
        )}
        {chat.storageError && (
          <p className="notice" role="status">
            {chat.storageError}
          </p>
        )}
        {chat.config?.configured === false && (
          <p className="notice" role="alert">
            服务端未设置 DEEPSEEK_API_KEY，请配置后重新启动。
          </p>
        )}
        {chat.error && (
          <div className="request-error" role="alert">
            <span>{chat.error}</span>
            {chat.retry && (
              <Button variant="ghost" size="sm" onClick={chat.retry} disabled={chat.busy}>
                <RotateCcw size={14} />
                重试
              </Button>
            )}
          </div>
        )}
        <form
          className="composer"
          onSubmit={(event) => {
            event.preventDefault();
            send();
          }}
        >
          <textarea
            ref={input}
            value={draft}
            maxLength={32000}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault();
                send();
              }
            }}
            placeholder="输入问题、网址，或粘贴一组数据…"
            aria-label="消息"
            rows={1}
          />
          <div className="composer-bottom">
            <div className="composer-options">
              <span className="model-label">
                <span className={`status-dot ${chat.config?.configured ? 'ready' : ''}`} />
                {chat.config?.model ?? '连接中'}
              </span>
            </div>
            {chat.busy ? (
              <Button
                type="button"
                className="send-button"
                size="icon"
                aria-label="停止生成"
                onClick={chat.stop}
              >
                <Square size={14} fill="currentColor" />
              </Button>
            ) : (
              <Button
                type="submit"
                className="send-button"
                size="icon"
                disabled={!draft.trim() || !chat.config?.configured}
                aria-label="发送消息"
              >
                <ArrowUp size={18} />
              </Button>
            )}
          </div>
        </form>
        <div className="composer-hint">
          <span>对话保存在当前浏览器</span>
          <span>Enter 发送 · Shift + Enter 换行</span>
        </div>
      </footer>
      {chat.permission && (
        <PermissionDialog
          key={chat.permission.id}
          request={chat.permission}
          onDecision={chat.decidePermission}
        />
      )}
    </div>
  );
}
