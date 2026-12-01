import { useEffect, useRef, useState } from 'react';
import type { A2uiClientAction } from '@a2ui/web_core/v0_9';
import { ChartNoAxesCombined, ListFilter, TextCursorInput } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogHeader } from './ui/dialog';
import { Button } from './ui/button';
import { A2uiView } from './a2ui-view';
import {
  chartExample,
  formExample,
  listExample,
  tableExample,
  weatherExample,
} from '@/lib/examples';
import { lookupWeather } from '@/lib/weather-action';
import schema from '@/lib/a2ui/catalog.json';

const names = Object.keys(schema.components);
const previews = [
  ['bar', '柱状图'],
  ['line', '折线图'],
  ['area', '面积图'],
  ['pie', '饼图'],
  ['form', '表单'],
  ['list', '列表'],
  ['table', '表格'],
  ['weather', '天气查询'],
] as const;

function WeatherPreview() {
  const [messages, setMessages] = useState<unknown[]>(weatherExample);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function submit(action: A2uiClientAction, snapshot: unknown[]) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(true);
    setError('');
    try {
      const update = await lookupWeather(action, controller.signal);
      if (!controller.signal.aborted) setMessages([...snapshot, update]);
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : '天气查询失败，请重试。');
      }
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return (
    <>
      <fieldset
        disabled={pending}
        aria-label="城市天气"
        className="min-w-0 disabled:pointer-events-none"
      >
        <A2uiView messages={messages} onAction={submit} />
      </fieldset>
      {pending && (
        <p role="status" className="demo-feedback">
          正在查询天气…
        </p>
      )}
      {error && (
        <p role="alert" className="notice">
          {error}
        </p>
      )}
    </>
  );
}

export function CatalogDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [preview, setPreview] = useState<(typeof previews)[number][0]>('bar');
  const [feedback, setFeedback] = useState('');
  const [query, setQuery] = useState('');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="catalog-dialog sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>组件预览</DialogTitle>
          <DialogDescription>交互示例</DialogDescription>
        </DialogHeader>
        <div className="preview-tabs" aria-label="选择示例">
          {previews.map(([key, label]) => (
            <Button
              key={key}
              size="sm"
              variant={preview === key ? 'secondary' : 'ghost'}
              aria-pressed={preview === key}
              onClick={() => {
                setPreview(key);
                setFeedback('');
              }}
            >
              {label}
            </Button>
          ))}
        </div>
        <div className="catalog-preview">
          {preview === 'weather' ? (
            <WeatherPreview />
          ) : (
            <A2uiView
              key={preview}
              messages={
                preview === 'list'
                  ? listExample()
                  : preview === 'table'
                    ? tableExample()
                    : preview === 'form'
                      ? formExample()
                      : chartExample(preview)
              }
              onAction={(action) => setFeedback(`收到表单：${JSON.stringify(action.context)}`)}
            />
          )}
          {feedback && (
            <p className="demo-feedback" role="status">
              {feedback}
            </p>
          )}
        </div>
        <div className="catalog-index">
          <label className="catalog-search">
            <ListFilter size={15} />
            <input
              placeholder="查找组件"
              aria-label="查找组件"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <div className="component-names">
            {names
              .filter((name) => name.toLowerCase().includes(query.toLowerCase()))
              .map((name) => (
                <span key={name}>
                  {name === 'Chart' ? (
                    <ChartNoAxesCombined size={12} />
                  ) : name === 'TextField' ? (
                    <TextCursorInput size={12} />
                  ) : null}
                  {name}
                </span>
              ))}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
