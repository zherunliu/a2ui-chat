import { Component, type ReactNode } from 'react';
import { Button } from './ui/button';

export class RenderBoundary extends Component<
  { children: ReactNode; resetKey?: unknown },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidUpdate(previous: Readonly<{ children: ReactNode; resetKey?: unknown }>) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey)
      this.setState({ failed: false });
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="notice" role="alert">
        <p>界面加载失败，请刷新或重新生成</p>
        <Button variant="ghost" size="sm" onClick={() => window.location.reload()}>
          刷新页面
        </Button>
      </div>
    );
  }
}
