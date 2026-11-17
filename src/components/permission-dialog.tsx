import { lazy, Suspense, useRef, useState } from 'react';
import type { PermissionRequest } from '../../shared/permission';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog';

const A2uiView = lazy(() => import('./a2ui-view').then((module) => ({ default: module.A2uiView })));

export function PermissionDialog({
  request,
  onDecision,
}: {
  request: PermissionRequest;
  onDecision: (id: string, approved: boolean, scope?: 'once' | 'task') => Promise<void>;
}) {
  const submitting = useRef(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function decide(approved: boolean, scope: 'once' | 'task' = 'once') {
    if (submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setError('');
    try {
      await onDecision(request.id, approved, scope);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : '无法提交授权，请重试。');
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }
  return (
    <Dialog
      modal={false}
      disablePointerDismissal
      open
      onOpenChange={(open) => {
        if (!open) void decide(false);
      }}
    >
      <DialogContent
        showOverlay={false}
        data-permission-mode={request.mode}
        className="permission-dialog top-auto left-auto right-4 bottom-4 translate-x-0 translate-y-0"
      >
        <DialogHeader>
          <DialogTitle>
            {request.mode === 'terminal'
              ? '终端执行权限'
              : request.mode === 'browser'
                ? '浏览器读取权限'
                : '本机读取权限'}
          </DialogTitle>
          <DialogDescription>应用权限请求 · 等待你的决定</DialogDescription>
        </DialogHeader>
        <div inert={busy} aria-busy={busy}>
          <Suspense fallback={<p>正在加载授权界面…</p>}>
            <A2uiView
              messages={request.messages}
              onAction={(action) => {
                if (action.surfaceId !== request.surfaceId) return;
                if (action.name === 'allow') void decide(true);
                if (action.name === 'allow_task' && request.mode === 'terminal')
                  void decide(true, 'task');
                if (action.name === 'deny') void decide(false);
              }}
            />
          </Suspense>
        </div>
        {error && (
          <p role="alert" className="notice">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
