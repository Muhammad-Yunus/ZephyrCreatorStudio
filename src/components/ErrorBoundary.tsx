import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
  traceId: string;
  stack: string;
  copied: boolean;
}

function makeTraceId(): string {
  const rand = Math.random().toString(36).slice(2, 8).toUpperCase();
  return `ERR-${rand}`;
}

export class ErrorBoundary extends Component<Props, State> {
  public state: State = {
    hasError: false,
    message: '',
    traceId: '',
    stack: '',
    copied: false,
  };

  public static getDerivedStateFromError(error: Error): Partial<State> {
    return {
      hasError: true,
      message: error.message || 'Unexpected rendering error',
      traceId: makeTraceId(),
      stack: error.stack ?? '',
      copied: false,
    };
  }

  public componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('[ErrorBoundary]', {
      traceId: this.state.traceId || makeTraceId(),
      name: error.name,
      message: error.message,
      stack: error.stack,
      componentStack: info.componentStack,
    });
  }

  private handleCopy = async () => {
    const details = [
      `Trace ID: ${this.state.traceId}`,
      `Message: ${this.state.message}`,
      this.state.stack ? `\nStack:\n${this.state.stack}` : '',
    ]
      .filter(Boolean)
      .join('\n');
    try {
      await navigator.clipboard.writeText(details);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = details;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
    }
    this.setState({ copied: true });
    window.setTimeout(() => this.setState({ copied: false }), 1600);
  };

  private handleRecover = () => {
    this.setState({ hasError: false, message: '', traceId: '', stack: '', copied: false });
  };

  public render() {
    if (this.state.hasError) {
      return (
        <div className="h-screen w-screen bg-[#F8FAFC] flex items-center justify-center p-6">
          <div className="max-w-[500px] w-full bg-white border border-[#E2E8F0] rounded-xl shadow-sm p-6 space-y-3.5">
            <div className="flex items-start justify-between gap-3">
              <h1 className="text-[15px] font-semibold text-[#0F172A]">
                Zephyr Creator Studio encountered an error
              </h1>
              {this.state.traceId && (
                <span className="font-mono text-[10.5px] text-slate-500 bg-slate-100 border border-slate-200 rounded px-1.5 py-0.5 shrink-0">
                  {this.state.traceId}
                </span>
              )}
            </div>
            <p className="text-[12px] font-mono text-rose-700 bg-rose-50 border border-rose-200 rounded p-2.5 break-all">
              {this.state.message}
            </p>
            <p className="text-[11.5px] text-slate-500 leading-relaxed">
              Your saved schematic in SQLite is safe. Try recovering in place, or reload the workspace if the issue persists.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleRecover}
                className="h-[34px] px-4 rounded-md bg-[#0070C5] text-white text-[12px] font-medium hover:bg-[#005EA6]"
              >
                Try Recover
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="h-[34px] px-4 rounded-md bg-[#0F172A] text-white text-[12px] font-medium hover:bg-[#1E293B]"
              >
                Reload Workspace
              </button>
              <button
                type="button"
                onClick={() => void this.handleCopy()}
                className="h-[34px] px-3 rounded-md border border-[#E2E8F0] bg-white text-slate-700 text-[12px] font-medium hover:bg-slate-50"
              >
                {this.state.copied ? 'Copied Details' : 'Copy Error'}
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
