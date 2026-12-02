import { surfaceMessages } from '../lib/a2ui/action';
import { renderMarkdown } from '@a2ui/markdown-it';
import { A2uiSurface, MarkdownContext, type ReactComponentImplementation } from '@a2ui/react/v0_9';
import {
  A2uiMessageListSchema,
  MessageProcessor,
  type A2uiClientAction,
  type A2uiMessage,
  type SurfaceModel,
} from '@a2ui/web_core/v0_9';
import { useEffect, useRef, useState } from 'react';
import { RenderBoundary } from './render-boundary';
import { shadcnCatalog } from '@/catalog';

function SurfaceContent({
  messages,
  onAction,
}: {
  messages: unknown[];
  onAction: (action: A2uiClientAction, snapshot: A2uiMessage[]) => void;
}) {
  const callback = useRef(onAction);
  callback.current = onAction;
  const runtime = useRef<{
    processor: MessageProcessor<ReactComponentImplementation>;
    applied: unknown[];
    generation: number;
  } | null>(null);
  const [view, setView] = useState<{
    surfaces: SurfaceModel<ReactComponentImplementation>[];
    generation: number;
  }>({ surfaces: [], generation: 0 });
  const [error, setError] = useState('');
  useEffect(() => {
    const previous = runtime.current;
    // Normal updates append messages. Editing/retrying may replace history and requires a fresh model.
    if (
      !previous ||
      previous.applied.length > messages.length ||
      previous.applied.some((message, index) => message !== messages[index])
    ) {
      previous?.processor.dispose();
      runtime.current = {
        processor: new MessageProcessor<ReactComponentImplementation>([shadcnCatalog], (action) => {
          const surface = runtime.current?.processor.model.surfacesMap.get(action.surfaceId);
          const snapshot = surfaceMessages(runtime.current?.applied ?? [], action.surfaceId);
          if (surface)
            snapshot.push({
              version: 'v0.9',
              updateDataModel: {
                surfaceId: action.surfaceId,
                path: '/',
                value: structuredClone(surface.dataModel.get<unknown>('/')),
              },
            });
          callback.current(action, snapshot);
        }),
        applied: [],
        generation: (previous?.generation ?? 0) + 1,
      };
      setError('');
    }
    const current = runtime.current!;
    const { processor, generation } = current;
    const refresh = () =>
      setView({ surfaces: Array.from(processor.model.surfacesMap.values()), generation });
    const created = processor.onSurfaceCreated(refresh);
    const deleted = processor.onSurfaceDeleted(refresh);
    try {
      const incoming = A2uiMessageListSchema.parse(messages.slice(current.applied.length));
      // The processor mutates data model values in place. Keep the recorded messages separate.
      processor.processMessages(structuredClone(incoming));
      current.applied = messages.slice();
      refresh();
    } catch {
      processor.dispose();
      runtime.current = null;
      setView({ surfaces: [], generation });
      setError('界面加载失败，请重新生成');
    }
    return () => {
      created.unsubscribe();
      deleted.unsubscribe();
    };
  }, [messages]);
  useEffect(
    () => () => {
      runtime.current?.processor.dispose();
      runtime.current = null;
    },
    [],
  );
  return (
    <MarkdownContext.Provider value={renderMarkdown}>
      {error && (
        <p className="notice" role="alert">
          {error}
        </p>
      )}
      {view.surfaces.map((surface) => (
        <div className="surface" key={`${view.generation}:${surface.id}`}>
          <A2uiSurface surface={surface} />
        </div>
      ))}
    </MarkdownContext.Provider>
  );
}

export function A2uiView(props: {
  messages: unknown[];
  onAction: (action: A2uiClientAction, snapshot: A2uiMessage[]) => void;
}) {
  return (
    <RenderBoundary resetKey={props.messages}>
      <SurfaceContent {...props} />
    </RenderBoundary>
  );
}
