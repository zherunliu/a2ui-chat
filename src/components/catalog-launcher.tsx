import { RenderBoundary } from './render-boundary';
import { lazy, Suspense, useState } from 'react';
import { Braces } from 'lucide-react';
import { Button } from './ui/button';

const CatalogDialog = lazy(() =>
  import('./catalog-dialog').then((module) => ({ default: module.CatalogDialog })),
);

export function CatalogLauncher() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="ghost" className="catalog-trigger" onClick={() => setOpen(true)}>
        <Braces size={16} />
        组件
      </Button>
      {open && (
        <RenderBoundary>
          <Suspense
            fallback={
              <span role="status" className="working-label">
                加载中…
              </span>
            }
          >
            <CatalogDialog open={open} onOpenChange={setOpen} />
          </Suspense>
        </RenderBoundary>
      )}
    </>
  );
}
