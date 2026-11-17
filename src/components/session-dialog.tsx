import { useState } from 'react';
import { Download, History, Trash2 } from 'lucide-react';
import { Button } from './ui/button';
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogTrigger,
} from './ui/dialog';
import type { Session } from '../lib/chat';

function exportSession(session: Session) {
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(session, null, 2)], { type: 'application/json' }),
  );
  const link = document.createElement('a');
  link.href = url;
  link.download = `chat-${session.id}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function SessionDialog({
  sessions,
  activeId,
  busy,
  onSelect,
  onDelete,
}: {
  sessions: Session[];
  activeId: string;
  busy: boolean;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="ghost" disabled={busy} aria-label="历史对话" />}>
        <History size={16} />
        <span className="history-label">历史</span>
      </DialogTrigger>
      <DialogContent className="session-dialog">
        <DialogHeader>
          <DialogTitle>历史对话</DialogTitle>
          <DialogDescription>保存在当前浏览器，可导出备份。</DialogDescription>
        </DialogHeader>
        <div className="session-list">
          {[...sessions]
            .sort((a, b) => b.updatedAt - a.updatedAt)
            .map((session) => (
              <div
                className={`session-row ${session.id === activeId ? 'active' : ''}`}
                key={session.id}
              >
                <button
                  className="session-select"
                  onClick={() => {
                    onSelect(session.id);
                    setOpen(false);
                  }}
                >
                  <strong>{session.title}</strong>
                  <span>
                    {new Date(session.updatedAt).toLocaleString('zh-CN', {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}{' '}
                    · {session.messages.length} 条消息
                  </span>
                </button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`导出 ${session.title}`}
                  onClick={() => exportSession(session)}
                >
                  <Download />
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={`删除 ${session.title}`}
                  onClick={() => {
                    if (window.confirm(`删除「${session.title}」？此操作无法撤销。`))
                      onDelete(session.id);
                  }}
                >
                  <Trash2 />
                </Button>
              </div>
            ))}
        </div>
      </DialogContent>
    </Dialog>
  );
}
