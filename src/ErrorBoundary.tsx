import { Component } from 'react';
import type { ReactNode } from 'react';

// Without this, any throw during render unmounts the whole tree and the window
// shows the bare #050711 background, which reads as the app going black.
export default class ErrorBoundary extends Component<{ children: ReactNode }, { message: string }> {
  state = { message: '' };

  static getDerivedStateFromError(error: unknown) {
    return { message: error instanceof Error ? error.message : String(error) };
  }

  componentDidCatch(error: unknown, info: { componentStack?: string | null }) {
    // A packaged build has no devtools, so keep the stack somewhere reachable.
    console.error('界面渲染出错', error, info.componentStack);
  }

  render() {
    if (!this.state.message) return this.props.children;
    return (
      <div className="crash-screen">
        <strong>界面出错了</strong>
        <p>你的作文已经保存在本地文库目录，重新载入不会丢失文件。</p>
        <code>{this.state.message}</code>
        <button type="button" onClick={() => window.location.reload()}>重新载入</button>
      </div>
    );
  }
}
