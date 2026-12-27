import { Component, StrictMode, type ErrorInfo, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import './index.css';

class RootErrorBoundary extends Component<
  { children: ReactNode },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: ReactNode }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || String(error) };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[PocketGPT Root Error]', error, info.componentStack);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div
          style={{
            minHeight: '100vh',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '24px',
            background: '#fcfbf9',
            color: '#262522',
            fontFamily: 'system-ui, -apple-system, sans-serif',
          }}
        >
          <div style={{ maxWidth: '460px', width: '100%', textAlign: 'center' }}>
            <h2 style={{ fontSize: '18px', fontWeight: 600, marginBottom: '8px' }}>
              页面遇到一点渲染异常
            </h2>
            <p
              style={{
                fontSize: '13px',
                color: '#6b6760',
                marginBottom: '16px',
                wordBreak: 'break-word',
              }}
            >
              {this.state.message}
            </p>
            <div style={{ display: 'flex', gap: '10px', justifyContent: 'center' }}>
              <button
                type="button"
                onClick={() => window.location.reload()}
                style={{
                  padding: '8px 18px',
                  borderRadius: '999px',
                  border: 'none',
                  background: '#1c1b18',
                  color: '#fff',
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                刷新重试
              </button>
              <button
                type="button"
                onClick={() => {
                  try {
                    localStorage.removeItem('pgpt_appearance');
                  } catch {
                    // ignore
                  }
                  window.location.reload();
                }}
                style={{
                  padding: '8px 18px',
                  borderRadius: '999px',
                  border: '1px solid rgba(0,0,0,0.16)',
                  background: '#fff',
                  color: '#262522',
                  fontSize: '13px',
                  cursor: 'pointer',
                }}
              >
                重置外观并刷新
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <RootErrorBoundary>
      <App />
    </RootErrorBoundary>
  </StrictMode>
);
