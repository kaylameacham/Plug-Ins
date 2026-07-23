import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';

// Surface real errors instead of Sigma's generic "An error has occurred".
class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null; info: string }
> {
  state = { error: null as Error | null, info: '' };

  static getDerivedStateFromError(error: Error) {
    return { error, info: '' };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    // eslint-disable-next-line no-console
    console.error('[plugin] error:', error, info);
    this.setState({ error, info: info.componentStack || '' });
  }

  render() {
    if (this.state.error) {
      return (
        <div style={{ padding: 16, font: '12px/1.5 ui-monospace, monospace', color: '#b91c1c', overflow: 'auto', height: '100%' }}>
          <div style={{ fontWeight: 700, marginBottom: 8 }}>Plugin error</div>
          <div style={{ whiteSpace: 'pre-wrap', color: '#111' }}>{String(this.state.error?.message || this.state.error)}</div>
          {this.state.error?.stack && (
            <pre style={{ whiteSpace: 'pre-wrap', color: '#6b7280', marginTop: 8 }}>{this.state.error.stack}</pre>
          )}
        </div>
      );
    }
    return this.props.children;
  }
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </React.StrictMode>
);
