import { useState } from 'react';
import { ChartNoAxesCombined, ListFilter, TextCursorInput } from 'lucide-react';
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogHeader } from './ui/dialog';
import { Button } from './ui/button';
import { A2uiView } from './a2ui-view';
import { chartExample, formExample, listExample, tableExample } from '@/lib/examples';
import schema from '@/lib/a2ui/catalog.json';

const names = Object.keys(schema.components);
export function CatalogDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [preview, setPreview] = useState('bar');
  const [feedback, setFeedback] = useState('');
  const [query, setQuery] = useState('');
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="catalog-dialog sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>组件预览</DialogTitle>
          <DialogDescription>本地示例，不调用模型。对话中可按需组合这些组件。</DialogDescription>
        </DialogHeader>
        <div className="preview-tabs" aria-label="选择示例">
          {(
            [
              ['bar', '柱状图'],
              ['line', '折线图'],
              ['area', '面积图'],
              ['pie', '饼图'],
              ['form', '表单'],
              ['list', '列表'],
              ['table', '表格'],
            ] as const
          ).map(([key, label]) => (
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
          <A2uiView
            key={preview}
            messages={
              preview === 'list'
                ? listExample()
                : preview === 'table'
                  ? tableExample()
                  : preview === 'form'
                    ? formExample()
                    : chartExample(preview as 'bar' | 'line' | 'area' | 'pie')
            }
            onAction={(action) => setFeedback(`收到表单：${JSON.stringify(action.context)}`)}
          />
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
