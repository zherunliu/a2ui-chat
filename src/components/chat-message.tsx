import { RenderBoundary } from './render-boundary';
import {
  lazy,
  Suspense,
  Children,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Check, Copy, Pencil, RotateCcw } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button } from './ui/button';
import type { Message } from '../lib/chat';
import type { UiAction } from '../hooks/use-chat';

const A2uiView = lazy(() => import('./a2ui-view').then((module) => ({ default: module.A2uiView })));

export function Mark({ small = false }: { small?: boolean }) {
  return (
    <span className={`mark ${small ? 'mark-small' : ''}`} aria-hidden="true">
      <i />
      <b />
      <i />
    </span>
  );
}
function CopyButton({ text, label = '复制回复' }: { text: string; label?: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <>
      <Button
        size="icon-xs"
        variant="ghost"
        aria-label={state === 'copied' ? '已复制' : label}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setState('copied');
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setState('idle'), 1500);
          } catch {
            setState('failed');
          }
        }}
      >
        {state === 'copied' ? <Check /> : <Copy />}
      </Button>
      {state === 'failed' && <span role="status">复制失败</span>}
    </>
  );
}
function textContent(node: ReactNode): string {
  return Children.toArray(node)
    .map((child) =>
      typeof child === 'string' || typeof child === 'number'
        ? String(child)
        : isValidElement<{ children?: ReactNode }>(child)
          ? textContent(child.props.children)
          : '',
    )
    .join('');
}
function CodeBlock({ children }: { children?: ReactNode }) {
  return (
    <div className="code-block">
      <div className="code-tools">
        <CopyButton text={textContent(children)} label="复制代码" />
      </div>
      <pre>{children}</pre>
    </div>
  );
}

interface ChatMessageProps {
  message: Message;
  busy: boolean;
  generating: boolean;
  progress: string;
  weatherStatus: { status: 'pending' } | { status: 'error'; message: string } | null;
  canRegenerate: boolean;
  onRegenerate: () => void;
  onEdit: (text: string) => void;
  onAction: (action: UiAction) => void;
}
export function ChatMessage({
  message: m,
  busy,
  generating,
  progress,
  weatherStatus,
  canRegenerate,
  onRegenerate,
  onEdit,
  onAction,
}: ChatMessageProps) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(m.text);
  return (
    <article className={`message ${m.role}`}>
      {m.role === 'assistant' && (
        <div className="assistant-label">
          <Mark small />
          <span>助手</span>
        </div>
      )}
      <div className="message-body">
        {m.role === 'user' ? (
          <>
            {editing ? (
              <form
                className="message-editor"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (draft.trim()) {
                    setEditing(false);
                    onEdit(draft.trim());
                  }
                }}
              >
                <textarea
                  aria-label="编辑消息"
                  value={draft}
                  onChange={(event) => setDraft(event.target.value)}
                  maxLength={32000}
                />
                <p>重发后，将替换这条消息及后续回复。</p>
                <div>
                  <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                    取消
                  </Button>
                  <Button type="submit" disabled={!draft.trim() || busy}>
                    保存并重发
                  </Button>
                </div>
              </form>
            ) : (
              <p>{m.text}</p>
            )}
            {!busy && !m.modelText && !editing && (
              <div className="message-tools">
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label="编辑消息"
                  onClick={() => {
                    setDraft(m.text);
                    setEditing(true);
                  }}
                >
                  <Pencil />
                </Button>
              </div>
            )}
          </>
        ) : (
          <>
            <div className="markdown">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{
                  a: ({ children, ...props }) => (
                    <a {...props} target="_blank" rel="noopener noreferrer">
                      {children}
                    </a>
                  ),
                  pre: CodeBlock,
                }}
              >
                {m.text}
              </ReactMarkdown>
            </div>
            {m.a2ui?.length ? (
              <>
                <fieldset className="surface-fieldset" disabled={busy} aria-label="交互界面">
                  <RenderBoundary>
                    <Suspense fallback={<p role="status">正在加载界面…</p>}>
                      <A2uiView
                        messages={m.a2ui}
                        onAction={(value, surface) => onAction({ target: m.id, value, surface })}
                      />
                    </Suspense>
                  </RenderBoundary>
                </fieldset>
                {weatherStatus?.status === 'pending' && (
                  <p className="demo-feedback" role="status">
                    正在查询天气…
                  </p>
                )}
                {weatherStatus?.status === 'error' && (
                  <p className="notice" role="alert">
                    {weatherStatus.message}
                  </p>
                )}
                <details className="source-details">
                  <summary>查看界面数据</summary>
                  <pre>{JSON.stringify(m.a2ui, null, 2)}</pre>
                </details>
              </>
            ) : null}
            {m.localReads?.length ? (
              <details className="web-sources">
                <summary>本机读取 · {m.localReads.length}</summary>
                <ul>
                  {m.localReads.map((read) => (
                    <li key={read.id}>
                      {read.url ? (
                        <a href={read.url} target="_blank" rel="noopener noreferrer">
                          {read.url}
                        </a>
                      ) : (
                        <span>无效地址</span>
                      )}
                      <span>
                        {read.method === 'browser' ? '浏览器 · ' : ''}
                        {read.status === 'success'
                          ? read.truncated
                            ? '已读取 · 内容已截取'
                            : '已读取'
                          : read.error}
                      </span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {m.sources?.length ? (
              <details className="web-sources">
                <summary>网页来源 · {m.sources.length}</summary>
                <ul>
                  {m.sources.map((source) => (
                    <li key={source.url}>
                      <a href={source.url} target="_blank" rel="noopener noreferrer">
                        {source.title || new URL(source.url).hostname}
                      </a>
                      <span>{new URL(source.url).hostname}</span>
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {m.notices?.map((notice, index) => (
              <p className="notice" role="status" key={index}>
                {notice}
              </p>
            ))}
            {generating && (
              <span className="working" role="status">
                <i />
                <i />
                <i />
                <span className="working-label">{progress}</span>
              </span>
            )}
            {!busy && (
              <div className="message-tools">
                {m.text && <CopyButton text={m.text} />}{' '}
                {canRegenerate && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label="重新生成"
                    onClick={onRegenerate}
                  >
                    <RotateCcw />
                  </Button>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </article>
  );
}
