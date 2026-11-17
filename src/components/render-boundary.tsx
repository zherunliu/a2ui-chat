import { Component, type ReactNode } from 'react';
import { Button } from './ui/button';

export class RenderBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="notice" role="alert">
        <p>界面暂时无法显示，文字回复仍可阅读。可以刷新重试，或让助手重新生成。</p>
        <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>
          刷新页面
        </Button>
      </div>
    );
  }
}
